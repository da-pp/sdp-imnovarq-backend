import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { EstadoObra, Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AlcanceClientes } from '../../clientes/alcance.js';
import { AccesoMateriales, exigirObraAbierta, rolDe } from '../acceso.js';
import { ENTIDAD_FACTURA_DIRECTA } from '../archivos/registro.js';
import {
  type RolMateriales,
  transicionEntrega,
  transicionPedido,
} from '../dominio/estados.js';
import type {
  CancelacionEntrega,
  CompraDirecta,
  HabilitacionInicio,
  Recepcion,
  Reprogramacion,
} from '../esquemas.js';
import {
  claveObraMateriales,
  EVENTOS_MATERIALES,
  type EventoEntrega,
} from '../eventos.js';
import {
  bloquearEntrega,
  cambiarEntrega,
  cambiarPedido,
  exigir,
  type Tx,
} from '../transiciones.js';
import {
  type EntregaConRelaciones,
  entregaVista,
  INCLUDE_ENTREGA,
  type Mirada,
} from '../vistas.js';
import { resolverProgramacion } from './programacion.js';

/** Reposición sin fecha vinculada a `origen`, con quien recibía (H4, T026). */
async function reposicion(
  tx: Tx,
  origen: {
    id: string;
    obraId: string;
    recibe: EntregaConRelaciones['recibe'];
    receptorUsuarioId: string | null;
    contactoExternoId: string | null;
  },
  pedidoIds: string[],
  usuarioId: string,
  motivo: string,
) {
  const repo = await tx.entregaMaterial.create({
    data: {
      obraId: origen.obraId,
      tipo: 'REPOSICION',
      origenEntregaId: origen.id,
      recibe: origen.recibe,
      receptorUsuarioId: origen.receptorUsuarioId,
      contactoExternoId: origen.contactoExternoId,
      registradaPor: usuarioId,
      pedidos: { create: pedidoIds.map((pedidoId) => ({ pedidoId })) },
    },
  });
  await tx.cambioEstadoEntrega.create({
    data: { entregaId: repo.id, de: null, a: 'EN_TRANSITO', usuarioId, motivo },
  });
  return repo;
}

type EntregaConObra = EntregaConRelaciones & {
  obra: { id: string; clienteId: string; estado: EstadoObra };
};

/** Entregas: recepción, reposición, habilitación, reprogramación y compras directas (RF-4 a RF-7). */
@Injectable()
export class EntregasMaterial {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly acceso: AccesoMateriales,
    private readonly archivos: ArchivosService,
    private readonly alcanceClientes: AlcanceClientes,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** Mirada de `u` sobre la entrega, o 404 si no la alcanza (plan §6.4). */
  private async alcance(u: UsuarioActual, e: EntregaConObra): Promise<Mirada> {
    switch (u.perfil) {
      case 'ARQUITECTA':
        return 'ARQ';
      case 'ADMINISTRACION':
        return 'ADM';
      case 'CONTRATISTA': {
        if (e.receptorUsuarioId === u.id) return 'CONT';
        const suyas = await this.prisma.tarea.count({
          where: {
            id: { in: e.pedidos.map((l) => l.pedido.tareaId) },
            asignacionVigente: { contratistaId: u.id, cerradaEn: null },
          },
        });
        if (suyas > 0) return 'CONT';
        break;
      }
      case 'CLIENTE':
      case 'CONTACTO':
        if (e.tipo === 'DIRECTA' || e.recibe === 'CLIENTE') {
          await this.acceso.obra(u, e.obraId);
          return 'CLI';
        }
        break;
    }
    throw new ErrorNegocio('NO_ENCONTRADO');
  }

  private async cargar(id: string): Promise<EntregaConObra> {
    const e = await this.prisma.entregaMaterial.findUnique({
      where: { id },
      include: {
        ...INCLUDE_ENTREGA,
        obra: { select: { id: true, clienteId: true, estado: true } },
      },
    });
    if (!e) throw new ErrorNegocio('NO_ENCONTRADO');
    return e;
  }

  private async vista(u: UsuarioActual, id: string) {
    const e = await this.cargar(id);
    return entregaVista(e, await this.alcance(u, e));
  }

  async detalle(u: UsuarioActual, id: string) {
    return this.vista(u, id);
  }

  /** Contratista: las de sus tareas o donde recibe. Cliente y contacto: sus directas y las que recibe. */
  async mias(u: UsuarioActual) {
    let where: Prisma.EntregaMaterialWhereInput;
    let mirada: Mirada;
    if (u.perfil === 'CONTRATISTA') {
      mirada = 'CONT';
      where = {
        OR: [
          { receptorUsuarioId: u.id },
          {
            pedidos: {
              some: {
                pedido: {
                  tarea: {
                    asignacionVigente: { contratistaId: u.id, cerradaEn: null },
                  },
                },
              },
            },
          },
        ],
      };
    } else if (u.perfil === 'CLIENTE' || u.perfil === 'CONTACTO') {
      mirada = 'CLI';
      where = {
        obra: { clienteId: { in: await this.alcanceClientes.propias(u) } },
        OR: [{ tipo: 'DIRECTA' }, { recibe: 'CLIENTE' }],
      };
    } else throw new ErrorNegocio('SIN_PERMISO');
    const es = await this.prisma.entregaMaterial.findMany({
      where: { ...where, estado: { not: 'CANCELADA' } },
      include: INCLUDE_ENTREGA,
      orderBy: [{ fecha: 'asc' }, { createdAt: 'asc' }],
    });
    return es.map((e) => entregaVista(e, mirada));
  }

  private evento(tx: Tx, topico: string, e: EventoEntrega) {
    return this.outbox.add(tx, {
      topic: topico,
      key: claveObraMateriales(e.obraId),
      payload: e,
    });
  }

  /** CA-4.1 a 4.3: Recibido (con foto) o Con faltantes por pedido, que genera la reposición. */
  async recibir(
    u: UsuarioActual,
    id: string,
    r: Recepcion,
    contexto?: ContextoPeticion,
  ) {
    const inicial = await this.cargar(id);
    await this.alcance(u, inicial);
    const rol = await this.acceso.rolReceptor(u, inicial);
    if (!rol) throw new ErrorNegocio('SIN_PERMISO');
    await this.prisma.$transaction(async (tx) => {
      const e = await bloquearEntrega(tx, id, r.version);
      const a = exigir(
        transicionEntrega(
          r.resultado === 'RECIBIDO' ? 'RECIBIR' : 'RECIBIR_CON_FALTANTES',
          e.estado,
          rol,
        ),
        'recibir la entrega',
      );
      exigirObraAbierta(inicial.obra);
      const fotos = await tx.fotoEntrega.findMany({
        where: { entregaId: id, archivoId: { in: r.fotoIds } },
        select: { archivoId: true },
      });
      if (fotos.length !== new Set(r.fotoIds).size)
        throw new ErrorNegocio(
          'VALIDACION',
          'Hay fotos que no son de esta entrega',
          {
            errores: [{ campo: 'fotoIds', mensaje: 'no son de esta entrega' }],
          },
        );
      if (r.resultado === 'RECIBIDO' && r.fotoIds.length === 0)
        throw new ErrorNegocio('FOTO_REQUERIDA');

      const lineas = await tx.entregaMaterialPedido.findMany({
        where: { entregaId: id },
        include: { pedido: true },
      });
      const lista = r.resultado === 'CON_FALTANTES' ? r.faltantes : [];
      // T029: una compra directa no tiene pedidos; sus faltantes van en texto libre.
      const directa = e.tipo === 'DIRECTA';
      if (lista.some((f) => (directa ? f.pedidoId : !f.pedidoId)))
        throw new ErrorNegocio(
          'VALIDACION',
          directa
            ? 'Una compra directa no tiene pedidos: contá qué faltó'
            : 'Cada faltante es de un pedido de la entrega',
          {
            errores: [
              {
                campo: 'faltantes',
                mensaje: directa ? 'sin pedidoId' : 'pedidoId obligatorio',
              },
            ],
          },
        );
      const faltantesDetalle =
        directa && lista.length ? lista.map((f) => f.detalle).join('; ') : null;
      const faltantes = new Map(
        directa ? [] : lista.map((f) => [f.pedidoId!, f] as const),
      );
      for (const pid of faltantes.keys())
        if (
          !lineas.some(
            (l) => l.pedidoId === pid && l.pedido.estado === 'COMPRADO',
          )
        )
          throw new ErrorNegocio(
            'VALIDACION',
            'El faltante no es de un pedido de esta entrega',
            {
              errores: [
                {
                  campo: 'faltantes',
                  mensaje: `pedido ${pid} fuera de la entrega`,
                },
              ],
            },
          );

      for (const l of lineas) {
        const f = faltantes.get(l.pedidoId);
        if (f) {
          await tx.entregaMaterialPedido.update({
            where: {
              entregaId_pedidoId: { entregaId: id, pedidoId: l.pedidoId },
            },
            data: { faltante: f.detalle, devolver: f.devolver ?? false },
          });
        } else if (l.pedido.estado === 'COMPRADO') {
          await cambiarPedido(
            tx,
            l.pedido,
            exigir(
              transicionPedido('ENTREGAR', l.pedido.estado, rol),
              'entregar el pedido',
            ),
            { usuarioId: u.id },
          );
        }
      }
      const ahora = this.reloj.ahora();
      await cambiarEntrega(tx, e, a, {
        usuarioId: u.id,
        extra: { recibidaPor: u.id, recibidaEn: ahora, faltantesDetalle },
      });
      if (faltantes.size > 0) {
        // H4: una reposición vinculada, sin fecha, que programa la Arquitecta.
        await reposicion(
          tx,
          e,
          [...faltantes.keys()],
          u.id,
          'Reposición de faltantes',
        );
      }
      await this.auditoria.registrar(
        {
          accion: 'MATERIALES_ENTREGA_RECIBIDA',
          usuarioId: u.id,
          contexto,
          entidad: 'entrega-material',
          entidadId: id,
          obraId: e.obraId,
          detalle: {
            resultado: r.resultado,
            fotos: r.fotoIds.length,
            faltantes: faltantes.size,
          },
        },
        tx,
      );
      await this.evento(tx, EVENTOS_MATERIALES.entregaRecibida, {
        obraId: e.obraId,
        entregaId: id,
        usuarioId: u.id,
      });
    });
    this.outbox.notify();
    return this.vista(u, id);
  }

  /** CA-4.4: la Arquitecta habilita el inicio ante faltantes, con motivo auditado. */
  async puedeIniciarIgual(
    u: UsuarioActual,
    id: string,
    h: HabilitacionInicio,
    contexto?: ContextoPeticion,
  ) {
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    const e = await this.cargar(id);
    exigirObraAbierta(e.obra);
    const cubre = e.pedidos.some(
      (l) => l.faltante !== null && l.pedido.tareaId === h.tareaId,
    );
    if (e.estado !== 'CON_FALTANTES' || !cubre)
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'Solo ante una entrega con faltantes de esa tarea',
      );
    await this.prisma.$transaction(async (tx) => {
      const previa = await tx.habilitacionInicioTarea.findUnique({
        where: { tareaId_entregaId: { tareaId: h.tareaId, entregaId: id } },
      });
      if (previa) return;
      await tx.habilitacionInicioTarea.create({
        data: {
          tareaId: h.tareaId,
          entregaId: id,
          motivo: h.motivo,
          usuarioId: u.id,
          fecha: this.reloj.ahora(),
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'MATERIALES_INICIO_HABILITADO',
          usuarioId: u.id,
          contexto,
          entidad: 'entrega-material',
          entidadId: id,
          obraId: e.obraId,
          detalle: { tareaId: h.tareaId, motivo: h.motivo },
        },
        tx,
      );
    });
    return this.vista(u, id);
  }

  /** La Arquitecta, o el cliente en sus compras directas. */
  private rolProgramador(u: UsuarioActual, e: EntregaConObra): RolMateriales {
    if (u.perfil === 'ARQUITECTA') return 'ARQ';
    if (
      (u.perfil === 'CLIENTE' || u.perfil === 'CONTACTO') &&
      e.tipo === 'DIRECTA'
    )
      return 'CLI';
    throw new ErrorNegocio('SIN_PERMISO');
  }

  /** CA-5.1, CA-6.2, CA-6.3: reprograma (o programa una reposición); el cronograma recalcula. */
  async reprogramar(
    u: UsuarioActual,
    id: string,
    p: Reprogramacion,
    contexto?: ContextoPeticion,
  ) {
    const inicial = await this.cargar(id);
    await this.alcance(u, inicial);
    const rol = this.rolProgramador(u, inicial);
    await this.prisma.$transaction(async (tx) => {
      const e = await bloquearEntrega(tx, id, p.version);
      exigir(
        transicionEntrega('REPROGRAMAR', e.estado, rol),
        'reprogramar la entrega',
      );
      exigirObraAbierta(inicial.obra);
      const prog = await resolverProgramacion(
        tx,
        inicial.obra,
        // El cliente no designa a la Arquitecta ni al contratista; conserva
        // al encargado o a su contacto (T030).
        rol === 'CLI' &&
          (p.recibe === 'ARQUITECTA' || p.recibe === 'CONTRATISTA')
          ? { ...p, recibe: 'CLIENTE' }
          : p,
        u,
      );
      const primera = e.fecha === null;
      await cambiarEntrega(tx, e, 'EN_TRANSITO', {
        usuarioId: u.id,
        motivo: primera ? 'Programada' : 'Reprogramada',
        extra: prog,
        fechaNueva: prog.fecha,
      });
      await this.auditoria.registrar(
        {
          accion: 'MATERIALES_ENTREGA_REPROGRAMADA',
          usuarioId: u.id,
          contexto,
          entidad: 'entrega-material',
          entidadId: id,
          obraId: e.obraId,
          detalle: {
            antes: e.fecha?.toISOString().slice(0, 10) ?? null,
            despues: p.fecha,
            desde: p.desde,
            hasta: p.hasta,
          },
        },
        tx,
      );
      if (prog.fueraReglamento)
        await this.auditoria.registrar(
          {
            accion: 'MATERIALES_ENTREGA_FUERA_REGLAMENTO',
            usuarioId: u.id,
            contexto,
            entidad: 'entrega-material',
            entidadId: id,
            obraId: e.obraId,
            detalle: {
              fecha: p.fecha,
              desde: p.desde,
              hasta: p.hasta,
              motivo: prog.motivoFueraReglamento,
            },
          },
          tx,
        );
      await this.evento(
        tx,
        primera
          ? EVENTOS_MATERIALES.entregaProgramada
          : EVENTOS_MATERIALES.entregaReprogramada,
        { obraId: e.obraId, entregaId: id, usuarioId: u.id },
      );
    });
    this.outbox.notify();
    return this.vista(u, id);
  }

  /** H5: cancela una entrega en tránsito, con motivo. */
  async cancelar(
    u: UsuarioActual,
    id: string,
    c: CancelacionEntrega,
    contexto?: ContextoPeticion,
  ) {
    const inicial = await this.cargar(id);
    await this.alcance(u, inicial);
    const rol = this.rolProgramador(u, inicial);
    await this.prisma.$transaction(async (tx) => {
      const e = await bloquearEntrega(tx, id, c.version);
      const a = exigir(
        transicionEntrega('CANCELAR', e.estado, rol),
        'cancelar la entrega',
      );
      await cambiarEntrega(tx, e, a, {
        usuarioId: u.id,
        motivo: c.motivo,
        extra: { motivoCancelacion: c.motivo },
      });
      // T026: lo comprado que no llegó pasa a una reposición sin fecha, para
      // que la tarea no quede frenada sin entrega que programar.
      if (e.tipo !== 'DIRECTA') {
        const lineas = await tx.entregaMaterialPedido.findMany({
          where: { entregaId: id, pedido: { estado: 'COMPRADO' } },
          select: { pedidoId: true },
        });
        if (lineas.length)
          await reposicion(
            tx,
            e,
            lineas.map((l) => l.pedidoId),
            u.id,
            `Reposición por cancelación: ${c.motivo}`,
          );
      }
      await this.auditoria.registrar(
        {
          accion: 'MATERIALES_ENTREGA_CANCELADA',
          usuarioId: u.id,
          contexto,
          entidad: 'entrega-material',
          entidadId: id,
          obraId: e.obraId,
          detalle: { motivo: c.motivo },
        },
        tx,
      );
      await this.evento(tx, EVENTOS_MATERIALES.entregaCancelada, {
        obraId: e.obraId,
        entregaId: id,
        usuarioId: u.id,
      });
    });
    this.outbox.notify();
    return this.vista(u, id);
  }

  /** CA-7.1, 7.2: el cliente registra su compra; solo se agenda la entrega, sin monto. */
  async compraDirecta(
    u: UsuarioActual,
    obraId: string,
    c: CompraDirecta,
    contexto?: ContextoPeticion,
  ) {
    if (u.perfil !== 'CLIENTE' && u.perfil !== 'CONTACTO')
      throw new ErrorNegocio('SIN_PERMISO');
    const obra = await this.acceso.obra(u, obraId);
    const previa = await this.prisma.entregaMaterial.findUnique({
      where: { id: c.id },
    });
    if (previa) {
      if (previa.obraId !== obraId || previa.tipo !== 'DIRECTA')
        throw new ErrorNegocio('CONFLICTO');
      return this.vista(u, previa.id);
    }
    exigirObraAbierta(obra);
    await this.prisma.$transaction(async (tx) => {
      if (c.facturaId) {
        const a = await tx.archivo.findUnique({
          where: { id: c.facturaId },
          include: { entregaFactura: { select: { id: true } } },
        });
        if (
          !a ||
          a.entidad !== ENTIDAD_FACTURA_DIRECTA ||
          a.entidadId !== obraId ||
          a.entregaFactura
        )
          throw new ErrorNegocio('COMPROBANTE_INVALIDO');
      }
      const prog = await resolverProgramacion(
        tx,
        obra,
        {
          fecha: c.fecha,
          desde: c.desde,
          hasta: c.hasta,
          motivoFueraReglamento: c.motivoFueraReglamento,
          recibe: c.contactoExternoId ? 'ENCARGADO' : 'CLIENTE',
          contactoExternoId: c.contactoExternoId,
        },
        u,
      );
      await tx.entregaMaterial.create({
        data: {
          id: c.id,
          obraId,
          tipo: 'DIRECTA',
          ...prog,
          proveedor: c.proveedor,
          descripcion: c.descripcion,
          facturaArchivoId: c.facturaId ?? null,
          registradaPor: u.id,
        },
      });
      await tx.cambioEstadoEntrega.create({
        data: {
          entregaId: c.id,
          de: null,
          a: 'EN_TRANSITO',
          usuarioId: u.id,
          fechaNueva: prog.fecha,
        },
      });
      if (prog.fueraReglamento)
        await this.auditoria.registrar(
          {
            accion: 'MATERIALES_ENTREGA_FUERA_REGLAMENTO',
            usuarioId: u.id,
            contexto,
            entidad: 'entrega-material',
            entidadId: c.id,
            obraId,
            detalle: {
              fecha: c.fecha,
              desde: c.desde,
              hasta: c.hasta,
              motivo: prog.motivoFueraReglamento,
            },
          },
          tx,
        );
      await this.evento(tx, EVENTOS_MATERIALES.compraDirectaRegistrada, {
        obraId,
        entregaId: c.id,
        usuarioId: u.id,
      });
    });
    this.outbox.notify();
    return this.vista(u, c.id);
  }

  /** CA-6.2 (H14): contactos externos de la obra o de su cliente. */
  async contactos(u: UsuarioActual, obraId: string) {
    if (rolDe(u) !== 'ARQ' && rolDe(u) !== 'CLI')
      throw new ErrorNegocio('SIN_PERMISO');
    const obra = await this.acceso.obra(u, obraId);
    const cs = await this.prisma.contactoExterno.findMany({
      where: { OR: [{ obraId }, { clienteId: obra.clienteId }] },
      select: { id: true, nombre: true, rol: true, telefono: true },
      orderBy: { nombre: 'asc' },
    });
    return cs;
  }

  /** Foto de la recepción: la ven quienes ven la entrega, salvo Administración (no ve fotos de obra). */
  async foto(u: UsuarioActual, id: string, archivoId: string) {
    const e = await this.cargar(id);
    const mirada = await this.alcance(u, e);
    if (mirada === 'ADM' || !e.fotos.some((f) => f.archivoId === archivoId))
      throw new ErrorNegocio('NO_ENCONTRADO');
    return this.archivos.abrir(archivoId, false);
  }

  /** Factura de la compra directa. */
  async factura(u: UsuarioActual, id: string) {
    const e = await this.cargar(id);
    await this.alcance(u, e);
    if (u.perfil === 'CONTRATISTA' || !e.facturaArchivoId)
      throw new ErrorNegocio('NO_ENCONTRADO');
    return this.archivos.abrir(e.facturaArchivoId, false);
  }
}
