import { Injectable } from '@nestjs/common';
import type { ContextoPeticion } from '../../common/contexto.js';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../common/idempotencia.js';
import type { ClientesPort, Prellenado } from '../../common/puertos.js';
import type { DatosFiscales } from '../../common/validacion/documento.js';
import { aE164 } from '../../common/validacion/telefono.js';
import type { Cliente, Prisma } from '../../generated/prisma/client.js';
import type { EstadoCliente } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { CAMPOS_FICHA, type Alta, type Edicion } from './esquemas.js';

type Tx = Prisma.TransactionClient;

/** La ficha como la devuelve la API (respuestas.cliente). */
export function clientePublico(c: Cliente) {
  return {
    id: c.id,
    tipo: c.tipo,
    nombre: c.nombre,
    apellido: c.apellido,
    razonSocial: c.razonSocial,
    tipoDocumento: c.tipoDocumento,
    documento: c.documento,
    condicionIva: c.condicionIva,
    email: c.email,
    telefono: c.telefonoE164,
    comoConocio: c.comoConocio,
    canalPreferido: c.canalPreferido,
    horarioContacto: c.horarioContacto,
    estado: c.estado,
    motivoInactivacion: c.motivoInactivacion,
    tieneCuenta: c.usuarioId !== null,
    createdAt: c.createdAt,
    actualizadoEn: c.updatedAt,
  };
}

/** Campos de la API → columnas. */
function aColumnas<T extends { telefono?: string | null }>(
  d: T,
): Omit<T, 'telefono'> & { telefonoE164?: string | null } {
  const { telefono, ...resto } = d;
  return telefono === undefined ? resto : { ...resto, telefonoE164: telefono };
}

const esUnico = (e: unknown) => (e as { code?: string }).code === 'P2002';

/**
 * Violación del CHECK `clientes_contacto_check` (23514): la ficha quedaría sin
 * email ni teléfono, por ejemplo con dos ediciones simultáneas (H19).
 */
const esSinContacto = (e: unknown): boolean => {
  const causa = (
    e as {
      meta?: {
        driverAdapterError?: { cause?: { code?: string; message?: string } };
      };
    }
  ).meta?.driverAdapterError?.cause;
  return (
    causa?.code === '23514' &&
    (causa.message ?? '').includes('clientes_contacto_check')
  );
};

/** H23: al vincular no queda email ni teléfono libres para crear la ficha. */
class SinContactoLibre extends Error {
  constructor(readonly campos: string[]) {
    super('Sin contacto libre para la ficha');
  }
}

/** Ficha, estados y vinculación con la cuenta del cliente (RF-1). */
@Injectable()
export class ClientesService implements ClientesPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
  ) {}

  /**
   * CA-1.2: fichas con el mismo email o teléfono. Para impedir el duplicado
   * cuentan solo las vigentes (como los índices únicos parciales); el aviso
   * (`incluirInactivos`) suma las inactivas para ofrecer reactivarlas (H1).
   */
  duplicados(
    datos: { email?: string | null; telefono?: string | null },
    excluir?: string,
    tx: Pick<Tx, 'cliente'> = this.prisma,
    incluirInactivos = false,
  ) {
    const o: Prisma.ClienteWhereInput[] = [];
    if (datos.email) o.push({ email: datos.email });
    if (datos.telefono) o.push({ telefonoE164: datos.telefono });
    if (!o.length) return Promise.resolve([]);
    return tx.cliente.findMany({
      where: {
        ...(incluirInactivos ? {} : { estado: { not: 'INACTIVO' } }),
        OR: o,
        ...(excluir ? { id: { not: excluir } } : {}),
      },
      select: { id: true, nombre: true, apellido: true, estado: true },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Lanza CLIENTE_DUPLICADO con la ficha existente para abrirla. */
  private async siHayDuplicado(
    datos: { email?: string | null; telefono?: string | null },
    excluir?: string,
  ): Promise<void> {
    const [existente] = await this.duplicados(datos, excluir);
    if (existente)
      throw new ErrorNegocio('CLIENTE_DUPLICADO', undefined, {
        clienteId: existente.id,
      });
  }

  /** Un choque con los índices únicos parciales es un duplicado, también en carrera. */
  private async traducirUnico(
    e: unknown,
    datos: { email?: string | null; telefono?: string | null },
    excluir?: string,
  ): Promise<never> {
    if (esUnico(e)) await this.siHayDuplicado(datos, excluir);
    throw e;
  }

  /**
   * Alta idempotente con el id del cliente (T033): el reintento con el mismo
   * id y los mismos campos de la ficha devuelve la existente.
   */
  alta(datos: Alta, actorId: string, contexto?: ContextoPeticion) {
    const pick = (o: Record<string, unknown>) =>
      Object.fromEntries(CAMPOS_FICHA.map((k) => [k, o[k]]));
    return altaIdempotente({
      id: datos.id,
      buscar: (id) => this.prisma.cliente.findUnique({ where: { id } }),
      igual: (c) => mismoCuerpo(pick(datos), pick(clientePublico(c))),
      publicar: clientePublico,
      crear: () => this.crear(datos, actorId, contexto),
    });
  }

  private async crear(
    datos: Alta,
    actorId: string,
    contexto?: ContextoPeticion,
  ) {
    await this.siHayDuplicado(datos);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const c = await tx.cliente.create({
          data: { ...aColumnas(datos), estado: 'POTENCIAL' },
        });
        await this.auditoria.registrar(
          {
            accion: 'CLIENTE_ALTA',
            usuarioId: actorId,
            contexto,
            entidad: 'cliente',
            entidadId: c.id,
            detalle: { estado: c.estado },
          },
          tx,
        );
        return clientePublico(c);
      });
    } catch (e) {
      return this.traducirUnico(e, datos);
    }
  }

  async buscar(id: string): Promise<Cliente> {
    const c = await this.prisma.cliente.findUnique({ where: { id } });
    if (!c) throw new ErrorNegocio('NO_ENCONTRADO');
    return c;
  }

  async editar(
    id: string,
    cambios: Edicion,
    actorId: string,
    contexto?: ContextoPeticion,
  ) {
    const actual = await this.buscar(id);
    const columnas = aColumnas(cambios) as Record<string, unknown>;
    const campos = Object.keys(cambios).filter((campo) => {
      const columna = campo === 'telefono' ? 'telefonoE164' : campo;
      const antes = actual[columna as keyof Cliente];
      const despues = columnas[columna];
      return antes !== despues;
    });
    if (!campos.length) return clientePublico(actual);
    // CA-1.1 sobre los valores resultantes: la ficha no queda sin contacto (H4).
    const email = cambios.email === undefined ? actual.email : cambios.email;
    const telefono =
      cambios.telefono === undefined ? actual.telefonoE164 : cambios.telefono;
    if (!email && !telefono) throw new ErrorNegocio('CONTACTO_REQUERIDO');
    const contacto = { email: cambios.email, telefono: cambios.telefono };
    if (actual.estado !== 'INACTIVO') await this.siHayDuplicado(contacto, id);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const c = await tx.cliente.update({ where: { id }, data: columnas });
        // Solo qué campos cambiaron: nunca sus valores (datos personales).
        await this.auditoria.registrar(
          {
            accion: 'CLIENTE_EDITADO',
            usuarioId: actorId,
            contexto,
            entidad: 'cliente',
            entidadId: id,
            detalle: { campos },
          },
          tx,
        );
        return clientePublico(c);
      });
    } catch (e) {
      // Otra edición simultánea borró el otro medio de contacto (H19).
      if (esSinContacto(e)) throw new ErrorNegocio('CONTACTO_REQUERIDO');
      return this.traducirUnico(e, contacto, id);
    }
  }

  /**
   * Transición condicionada al estado leído (estados.md, Cliente): si otra
   * operación lo cambió mientras tanto, la actualización no toca filas y es 409.
   */
  private async transicion(
    id: string,
    permitidos: EstadoCliente[],
    destino: (c: Cliente) => EstadoCliente,
    datos: Prisma.ClienteUpdateManyMutationInput,
    accion: 'CLIENTE_INACTIVADO' | 'CLIENTE_REACTIVADO',
    actorId: string,
    contexto?: ContextoPeticion,
  ) {
    const actual = await this.buscar(id);
    if (!permitidos.includes(actual.estado))
      throw new ErrorNegocio('TRANSICION_INVALIDA');
    const despues = destino(actual);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.cliente.updateMany({
          where: { id, estado: actual.estado },
          data: { ...datos, estado: despues },
        });
        if (count !== 1)
          throw new ErrorNegocio(
            'TRANSICION_INVALIDA',
            'El cliente cambió mientras se procesaba el pedido',
          );
        await this.auditoria.registrar(
          {
            accion,
            usuarioId: actorId,
            contexto,
            entidad: 'cliente',
            entidadId: id,
            detalle: { antes: actual.estado, despues },
          },
          tx,
        );
        return clientePublico(
          await tx.cliente.findUniqueOrThrow({ where: { id } }),
        );
      });
    } catch (e) {
      return this.traducirUnico(
        e,
        { email: actual.email, telefono: actual.telefonoE164 },
        id,
      );
    }
  }

  /** CA-1.5: manual, con motivo opcional. */
  inactivar(
    id: string,
    motivo: string | undefined,
    actorId: string,
    contexto?: ContextoPeticion,
  ) {
    return this.transicion(
      id,
      ['POTENCIAL', 'ACTIVO'],
      () => 'INACTIVO',
      { motivoInactivacion: motivo ?? null },
      'CLIENTE_INACTIVADO',
      actorId,
      contexto,
    );
  }

  /** CA-1.5: vuelve a Activo si tiene cuenta y a Potencial si no. */
  reactivar(id: string, actorId: string, contexto?: ContextoPeticion) {
    return this.transicion(
      id,
      ['INACTIVO'],
      (c) => (c.usuarioId ? 'ACTIVO' : 'POTENCIAL'),
      { motivoInactivacion: null },
      'CLIENTE_REACTIVADO',
      actorId,
      contexto,
    );
  }

  // ─── Vinculación con la cuenta (CA-1.4, ClientesPort) ─────────────────────

  async prellenado(clienteId: string): Promise<Prellenado> {
    const c = await this.prisma.cliente.findUnique({
      where: { id: clienteId },
    });
    if (!c) return { datosFiscales: {} };
    const definido = <T extends object>(o: T) =>
      Object.fromEntries(
        Object.entries(o).filter(([, v]) => v !== null && v !== undefined),
      ) as { [K in keyof T]?: NonNullable<T[K]> };
    return {
      ...definido({
        nombre: c.nombre,
        apellido: c.apellido,
        email: c.email,
        telefono: c.telefonoE164,
      }),
      datosFiscales: definido({
        tipoDocumento: c.tipoDocumento,
        numero: c.documento,
        condicionIva: c.condicionIva,
        razonSocial: c.razonSocial,
      }),
    };
  }

  async crearOVincular(datos: {
    usuarioId: string;
    presupuestoId: string;
    clienteId?: string;
    telefono?: string;
    datosFiscales?: DatosFiscales;
  }): Promise<{ clienteId: string }> {
    const usuario = await this.prisma.usuario.findUniqueOrThrow({
      where: { id: datos.usuarioId },
    });
    // En el login con el token (reintento, H23) el teléfono es el de la cuenta.
    const cargado = datos.telefono ?? usuario.telefono;
    const telefono = cargado ? aE164(cargado) : null;
    const f = datos.datosFiscales ?? {};
    // Lo que trae la cuenta, con las columnas de la ficha.
    const deLaCuenta: Partial<Record<keyof Cliente, string | null>> = {
      nombre: usuario.nombre,
      apellido: usuario.apellido,
      email: usuario.email,
      telefonoE164: telefono,
      tipoDocumento: f.tipoDocumento ?? null,
      documento: f.numero ?? null,
      condicionIva: f.condicionIva ?? null,
      razonSocial: f.razonSocial ?? null,
    };

    const enChoque = (libres: Record<string, string>) =>
      (['email', 'telefonoE164'] as const)
        .filter((c) => deLaCuenta[c] && !libres[c])
        .map((c) => (c === 'telefonoE164' ? 'telefono' : c));

    const vinculo = this.prisma.$transaction(async (tx) => {
      const propia = await tx.cliente.findUnique({
        where: { usuarioId: usuario.id },
      });
      if (propia) return { clienteId: propia.id };

      const ficha = await this.fichaParaVincular(
        tx,
        datos.clienteId,
        usuario.email,
      );
      if (!ficha) {
        const libres = await this.sinChoque(tx, deLaCuenta);
        if (!libres.email && !libres.telefonoE164)
          throw new SinContactoLibre(enChoque(libres));
        const c = await tx.cliente.create({
          data: {
            nombre: usuario.nombre,
            apellido: usuario.apellido,
            ...libres,
            estado: 'ACTIVO',
            usuarioId: usuario.id,
          } as Prisma.ClienteUncheckedCreateInput,
        });
        await this.auditoria.registrar(
          {
            accion: 'CLIENTE_ALTA',
            usuarioId: usuario.id,
            entidad: 'cliente',
            entidadId: c.id,
            detalle: { estado: c.estado, origen: 'CUENTA' },
          },
          tx,
        );
        return { clienteId: c.id };
      }

      // Completa los vacíos; lo que cargó la Arquitecta no se pisa y la
      // diferencia queda en la auditoría (solo el nombre del campo).
      const completar: Record<string, string> = {};
      const camposEnConflicto: string[] = [];
      for (const [columna, valor] of Object.entries(deLaCuenta)) {
        if (!valor) continue;
        const actual = ficha[columna as keyof Cliente];
        if (actual === null) completar[columna] = valor;
        else if (String(actual).toLowerCase() !== valor.toLowerCase())
          camposEnConflicto.push(
            columna === 'telefonoE164' ? 'telefono' : columna,
          );
      }
      const libres = await this.sinChoque(tx, completar, ficha.id);
      await tx.cliente.update({
        where: { id: ficha.id },
        data: {
          ...libres,
          estado: 'ACTIVO',
          usuarioId: usuario.id,
          motivoInactivacion: null,
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'CLIENTE_VINCULADO',
          usuarioId: usuario.id,
          entidad: 'cliente',
          entidadId: ficha.id,
          detalle: {
            antes: ficha.estado,
            despues: 'ACTIVO',
            presupuestoId: datos.presupuestoId,
            camposEnConflicto,
          },
        },
        tx,
      );
      return { clienteId: ficha.id };
    });
    return vinculo.catch(async (e: unknown) => {
      // H23: sin email ni teléfono libres no se crea la ficha; también si el
      // CHECK de contacto lo detecta en carrera. Queda para la Arquitecta.
      if (!(e instanceof SinContactoLibre) && !esSinContacto(e)) throw e;
      await this.auditoria.registrar({
        accion: 'CLIENTE_VINCULACION_PENDIENTE',
        usuarioId: usuario.id,
        entidad: 'usuario',
        entidadId: usuario.id,
        // Solo ids y nombres de campo: nunca los valores (datos personales).
        detalle: {
          presupuestoId: datos.presupuestoId,
          ...(datos.clienteId ? { clienteId: datos.clienteId } : {}),
          camposEnChoque:
            e instanceof SinContactoLibre
              ? e.campos
              : enChoque({} as Record<string, string>),
        },
      });
      // Sin el id de la otra ficha: quien se registra no debe verla.
      throw new ErrorNegocio(
        'CLIENTE_DUPLICADO',
        'Tu cuenta quedó creada, pero ya hay otro cliente con ese email o teléfono: el estudio lo va a revisar.',
      );
    });
  }

  /**
   * La ficha del presupuesto o, si no hay o no se puede usar, una Potencial
   * sin cuenta con el mismo email (H23). Bloqueada. Una Inactivo no se vincula
   * (Inactivo → Activo no está en estados.md y podría chocar con una ficha
   * vigente): se busca el respaldo o se crea otra (H15).
   */
  private async fichaParaVincular(
    tx: Tx,
    clienteId: string | undefined,
    email: string,
  ): Promise<Cliente | null> {
    const [delPresupuesto] = clienteId
      ? await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM clientes
          WHERE id = ${clienteId}::uuid AND usuario_id IS NULL
            AND estado <> 'INACTIVO'
          FOR UPDATE`
      : [];
    const [fila] = delPresupuesto
      ? [delPresupuesto]
      : await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM clientes
          WHERE email = ${email}::citext AND estado = 'POTENCIAL' AND usuario_id IS NULL
          ORDER BY created_at LIMIT 1
          FOR UPDATE`;
    return fila
      ? tx.cliente.findUniqueOrThrow({ where: { id: fila.id } })
      : null;
  }

  /** Quita email y teléfono si ya los usa otra ficha vigente (no se duplica al vincular). */
  private async sinChoque(
    tx: Tx,
    datos: Record<string, string | null | undefined>,
    excluir?: string,
  ): Promise<Record<string, string>> {
    const libres = Object.fromEntries(
      Object.entries(datos).filter(([, v]) => v),
    ) as Record<string, string>;
    if (
      libres.email &&
      (await this.duplicados({ email: libres.email }, excluir, tx)).length
    )
      delete libres.email;
    if (
      libres.telefonoE164 &&
      (await this.duplicados({ telefono: libres.telefonoE164 }, excluir, tx))
        .length
    )
      delete libres.telefonoE164;
    return libres;
  }
}
