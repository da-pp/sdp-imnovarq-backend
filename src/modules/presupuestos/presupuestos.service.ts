import { Inject, Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../common/idempotencia.js';
import {
  type HitoDeCliente,
  type PresupuestosDeClientePort,
  RELOJ,
  type RelojPort,
} from '../../common/puertos.js';
import type { Prisma, Presupuesto } from '../../generated/prisma/client.js';
import { hoyEnArgentina } from '../cobros/disparadores/fechas.js';
import {
  PROVEEDORES,
  type ProveedoresPort,
} from '../proveedores/puertos/proveedores.js';
import { planosDe } from './partidas/planos.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../auditoria/auditoria.service.js';
import { actor, type UsuarioActual } from '../auth/sesion-actual.js';
import { exigirClienteVigente } from '../clientes/vigente.js';
import {
  AMBIENTES_PARA_PRESUPUESTO,
  type AmbientesParaPresupuestoPort,
} from '../relevamientos/puertos.js';
import {
  cargar,
  codigoDe,
  COMPLETO,
  type PresupuestoCompleto,
  siguienteNumero,
  tomarBorrador,
  VIGENCIA_DIAS,
} from './carga.js';
import { copiarContenido } from './copia.js';
import { Enlaces } from './envio/enlace.js';
import type {
  AltaPresupuesto,
  EdicionPresupuesto,
  FiltroPresupuestos,
} from './esquemas.js';
import { resumenArquitecta, vistaArquitecta } from './vistas/arquitecta.js';

const NOMBRE_AMBIENTE: Record<string, string> = {
  COCINA: 'Cocina',
  BANO: 'Baño',
  DORMITORIO: 'Dormitorio',
  LIVING: 'Living',
  OFICINA: 'Oficina',
  OTRO: 'Otro',
};

/**
 * Origen de un alta que no es en blanco ni desde relevamiento: lo registran
 * las plantillas (T021). Copia la estructura al presupuesto recién creado.
 */
export type AplicarPlantilla = (
  tx: Prisma.TransactionClient,
  plantillaId: string,
  presupuesto: Presupuesto,
) => Promise<Aviso[]>;

/** Algo que el alta resolvió por su cuenta y conviene mostrar (CA-3.2). */
export type Aviso = {
  codigo: 'ITEM_INACTIVO_OMITIDO';
  itemCatalogoId: string;
  descripcion: string | null;
};

/** Presupuestos (spec 003, RF-5): alta, lectura, edición del borrador. */
@Injectable()
export class PresupuestosService implements PresupuestosDeClientePort {
  /** Lo registra PlantillasService (T021) al iniciar. */
  aplicarPlantilla?: AplicarPlantilla;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    @Inject(AMBIENTES_PARA_PRESUPUESTO)
    private readonly relevados: AmbientesParaPresupuestoPort,
    private readonly enlaces: Enlaces,
    @Inject(PROVEEDORES) private readonly proveedores: ProveedoresPort,
  ) {}

  ahora() {
    return this.reloj.ahora();
  }

  /** Spec 014 (plan §6.3): `{id, nombre}` del proveedor del encargo, solo para la Arquitecta. */
  private async proveedorDe(proveedorId: string | null) {
    if (!proveedorId) return null;
    const d = (await this.proveedores.nombres([proveedorId])).get(proveedorId);
    return d ? { id: proveedorId, nombre: d.nombre } : null;
  }

  /** Vista de la Arquitecta; las demás las arma el servicio de vistas (T023). */
  async vista(id: string, db: Prisma.TransactionClient = this.prisma) {
    const p = await cargar(db, id);
    const proveedor = await this.proveedorDe(p.proveedorId);
    const planos = await planosDe(db, p.partidas);
    const a = await db.apertura.aggregate({
      where: { presupuestoId: id },
      _min: { createdAt: true },
      _max: { createdAt: true },
      _count: true,
    });
    return vistaArquitecta(p, {
      ahora: this.ahora(),
      proveedor,
      planos,
      link: this.enlaces.deCifrado(p.tokenCifrado),
      aperturas: a._count
        ? {
            primera: a._min.createdAt!,
            ultima: a._max.createdAt!,
            cantidad: a._count,
          }
        : null,
    });
  }

  // ── Alta (CA-5.1 a CA-5.4) ──────────────────────────────────────────────

  crear(d: AltaPresupuesto, u: UsuarioActual) {
    const huella = (x: {
      clienteId: string;
      tipo: string;
      moneda?: string;
      objeto: string;
      direccion: string;
      obraId?: string | null;
      proveedorId?: string | null;
    }) => ({
      clienteId: x.clienteId,
      tipo: x.tipo,
      moneda: x.moneda ?? 'ARS',
      objeto: x.objeto,
      direccion: x.direccion,
      obraId: x.obraId ?? null,
      proveedorId: x.proveedorId ?? null,
    });
    return altaIdempotente({
      id: d.id,
      buscar: (id) => this.prisma.presupuesto.findUnique({ where: { id } }),
      // Sin proveedorId en el pedido no se compara (el duplicado lo copia).
      igual: (p) =>
        mismoCuerpo(
          huella(d),
          huella({ ...p, proveedorId: d.proveedorId && p.proveedorId }),
        ),
      publicar: (p) => this.vista(p.id),
      crear: () =>
        this.prisma.$transaction(async (tx) => {
          const { presupuesto, avisos } = await this.crearEn(tx, d, u);
          const vista = await this.vista(presupuesto.id, tx);
          return avisos.length ? { ...vista, avisos } : vista;
        }),
    });
  }

  /** El alta dentro de una transacción (también la usa «duplicar», T025). */
  async crearEn(
    tx: Prisma.TransactionClient,
    d: Omit<AltaPresupuesto, 'id'> & { id?: string },
    u: UsuarioActual,
  ): Promise<{ presupuesto: Presupuesto; avisos: Aviso[] }> {
    if (!(await tx.cliente.findUnique({ where: { id: d.clienteId } })))
      throw new ErrorNegocio('NO_ENCONTRADO');
    await exigirClienteVigente(tx, d.clienteId);

    let duplicado: PresupuestoCompleto | null = null;
    let relevamientoId: string | null = null;
    if (d.origen.tipo === 'DUPLICADO') {
      duplicado = await cargar(tx, d.origen.presupuestoId);
      if (duplicado.tipo !== d.tipo)
        throw new ErrorNegocio('TIPO_INCOMPATIBLE');
    }
    if (d.origen.tipo === 'RELEVAMIENTO') {
      const r = await tx.relevamiento.findUnique({
        where: { id: d.origen.relevamientoId },
        select: { clienteId: true },
      });
      if (!r) throw new ErrorNegocio('NO_ENCONTRADO');
      if (r.clienteId !== d.clienteId)
        throw new ErrorNegocio('RELEVAMIENTO_DE_OTRO_CLIENTE');
      if (d.tipo !== 'OBRA') throw new ErrorNegocio('TIPO_INCOMPATIBLE');
      relevamientoId = d.origen.relevamientoId;
    }

    // Spec 014 (H2, plan §6.3): el proveedor elegido tiene que estar activo;
    // el duplicado copia el del original solo si sigue activo (H14).
    let proveedorId: string | null = null;
    if (d.proveedorId)
      proveedorId = (await this.proveedores.exigirActivo(tx, d.proveedorId)).id;
    else if (duplicado?.proveedorId && d.tipo === 'ENCARGO') {
      const x = (await this.proveedores.nombres([duplicado.proveedorId])).get(
        duplicado.proveedorId,
      );
      if (x?.estado === 'ACTIVO') proveedorId = duplicado.proveedorId;
    }

    const p = await tx.presupuesto.create({
      data: {
        id: d.id,
        numero: await siguienteNumero(tx, this.ahora().getFullYear()),
        clienteId: d.clienteId,
        obraId: d.obraId,
        relevamientoId,
        proveedorId,
        tipo: d.tipo,
        moneda: d.moneda ?? 'ARS',
        objeto: d.objeto,
        direccion: d.direccion,
        vigenciaDias: duplicado?.vigenciaDias ?? VIGENCIA_DIAS,
        pctImprevistos: duplicado?.pctImprevistos ?? 0,
        discriminaIva: duplicado?.discriminaIva ?? false,
        variables: (duplicado?.variables ?? {}) as Prisma.InputJsonValue,
      },
    });

    if (duplicado) await copiarContenido(tx, duplicado, p.id);
    if (relevamientoId) {
      const ambientes = await this.relevados.de(relevamientoId);
      for (const [i, a] of ambientes.entries())
        await tx.ambientePresupuesto.create({
          data: {
            presupuestoId: p.id,
            nombre: a.nombre ?? NOMBRE_AMBIENTE[a.tipo] ?? a.tipo,
            orden: i,
          },
        });
    }
    let avisos: Aviso[] = [];
    if (d.origen.tipo === 'PLANTILLA') {
      if (!this.aplicarPlantilla) throw new ErrorNegocio('NO_ENCONTRADO');
      avisos = await this.aplicarPlantilla(tx, d.origen.plantillaId, p);
    }

    await this.auditoria.registrar(
      {
        accion: 'PRESUPUESTO_CREADO',
        usuarioId: actor(u),
        entidad: 'presupuesto',
        entidadId: p.id,
        detalle: { origen: d.origen.tipo, numero: p.numero },
      },
      tx,
    );
    return { presupuesto: p, avisos };
  }

  // ── Lectura ─────────────────────────────────────────────────────────────

  async listar(f: FiltroPresupuestos) {
    const ps = await this.prisma.presupuesto.findMany({
      where: { clienteId: f.clienteId, estado: f.estado },
      include: COMPLETO,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    return ps.map((p) => resumenArquitecta(p, this.ahora()));
  }

  /** Versión vigente de cada presupuesto del cliente (002/CA-2.1). */
  async deCliente(clienteId: string): Promise<HitoDeCliente[]> {
    const ps = await this.prisma.presupuesto.findMany({
      where: { clienteId, siguiente: null },
      orderBy: { createdAt: 'desc' },
    });
    return ps.map((p) => ({
      id: p.id,
      fecha: p.updatedAt,
      estado: p.estado,
      version: p.version,
      titulo: `${codigoDe(p)} · ${p.objeto}`,
    }));
  }

  // ── Edición del borrador (CA-12.3, plan §4.5) ───────────────────────────

  async editar(id: string, c: EdicionPresupuesto) {
    return this.prisma.$transaction(async (tx) => {
      const { tipo } = await tomarBorrador(tx, id, c.actualizadoEn);
      const { actualizadoEn: _, variables, proveedorId, ...datos } = c;
      // Spec 014 (H2): solo un encargo lleva proveedor, y activo.
      if (proveedorId !== undefined && tipo !== 'ENCARGO')
        throw new ErrorNegocio(
          'VALIDACION',
          'proveedorId: solo un encargo lleva proveedor',
        );
      if (proveedorId) await this.proveedores.exigirActivo(tx, proveedorId);
      // H3: un plazo fijo no puede ser pasado, y cargar uno borra el otro.
      const hoy = hoyEnArgentina(this.ahora()).toISOString().slice(0, 10);
      if (variables?.fecha_entrega && variables.fecha_entrega < hoy)
        throw new ErrorNegocio(
          'VALIDACION',
          'fecha_entrega: no puede ser una fecha pasada',
        );
      const plazo = {
        ...(variables?.fecha_entrega != null && { dias_entrega: null }),
        ...(variables?.dias_entrega != null && { fecha_entrega: null }),
      };
      const actual = await tx.presupuesto.findUniqueOrThrow({
        where: { id },
        select: { variables: true },
      });
      await tx.presupuesto.update({
        where: { id },
        data: {
          ...datos,
          ...(proveedorId !== undefined && { proveedorId }),
          ...(variables
            ? {
                variables: {
                  ...(actual.variables as object),
                  ...variables,
                  ...plazo,
                } as Prisma.InputJsonValue,
              }
            : {}),
        },
      });
      return this.vista(id, tx);
    });
  }
}
