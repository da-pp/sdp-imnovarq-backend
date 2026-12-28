import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { aDiaONull, aFecha } from '../../cronograma/dias.js';
import {
  CUOTAS_PRESUPUESTO,
  type CuotasPresupuestoPort,
} from '../../cobros/puertos/cuotas-presupuesto.js';
import {
  PROVEEDORES,
  type ProveedoresPort,
} from '../../proveedores/puertos/proveedores.js';
import {
  AccesoEncargos,
  exigirArquitecta,
  exigirLector,
  exigirOperador,
  rol,
} from '../acceso.js';
import { transicionEncargo } from '../dominio/estados.js';
import {
  admiteInstalacion,
  admiteRecibir,
  admiteReprogramar,
} from '../dominio/obra.js';
import type {
  CambioProveedor,
  Instalaciones,
  Recepcion,
  Reprogramacion,
} from '../esquemas.js';
import { diaEnArgentina } from '../fechas.js';
import { tareasDePartidaDeOtro } from '../instalaciones.js';
import {
  claveObraEncargos,
  type EventoEncargo,
  type EventoEntregaReprogramada,
  EVENTOS_ENCARGOS,
} from '../eventos.js';
import {
  bloquearEncargo,
  bloquearObraCompartida,
  registrarCambio,
} from '../transiciones.js';
import {
  type EncargoCompleto,
  type Extras,
  INCLUDE_ENCARGO,
  type Plano,
  vistaPorRol,
} from '../vistas.js';

type Tx = Prisma.TransactionClient;

/**
 * Lectura de encargos por rol (plan §6.5, §6.8) con su resumen: cuotas,
 * cobrado y saldo por el puerto CUOTAS_PRESUPUESTO (cobros), proveedor por
 * PROVEEDORES, pagos al proveedor y margen. Y el cambio de proveedor de la
 * Arquitecta (H2), que no toca el presupuesto enviado.
 */
@Injectable()
export class EncargosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoEncargos,
    private readonly auditoria: AuditoriaService,
    @Inject(CUOTAS_PRESUPUESTO) private readonly cuotas: CuotasPresupuestoPort,
    @Inject(PROVEEDORES) private readonly proveedores: ProveedoresPort,
    private readonly outbox: Outbox<Tx>,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** Puertos y tablas ajenas que arman las vistas de varios encargos. */
  private async extras(
    u: UsuarioActual,
    es: EncargoCompleto[],
  ): Promise<Map<string, Extras>> {
    const [resumenes, proveedores, permisos] = await Promise.all([
      this.cuotas.resumen(es.map((e) => e.presupuestoId)),
      this.proveedores.nombres(
        es.flatMap((e) => (e.proveedorId ? [e.proveedorId] : [])),
      ),
      this.acceso.permisosDe(u),
    ]);
    const partidas = es.flatMap((e) => e.presupuesto.partidas);
    const claves = partidas.flatMap((q) => (q.planoKey ? [q.planoKey] : []));
    const archivos = claves.length
      ? await this.prisma.archivo.findMany({
          where: { storageKey: { in: claves } },
          select: { id: true, storageKey: true, nombre: true, mime: true },
        })
      : [];
    const planos = new Map<string, Plano>(
      archivos.map((a) => [
        a.storageKey,
        { archivoId: a.id, nombre: a.nombre, mime: a.mime },
      ]),
    );
    const tareas = partidas.length
      ? await this.prisma.tarea.findMany({
          where: { partidaId: { in: partidas.map((q) => q.id) } },
          select: {
            id: true,
            titulo: true,
            inicio: true,
            fin: true,
            partidaId: true,
          },
          orderBy: [{ orden: 'asc' }, { id: 'asc' }],
        })
      : [];
    return new Map(
      es.map((e) => {
        const propias = new Set(e.presupuesto.partidas.map((q) => q.id));
        return [
          e.id,
          {
            resumen: resumenes.get(e.presupuestoId) ?? {
              cuotas: [],
              total: [],
              cobrado: [],
            },
            proveedor: e.proveedorId
              ? (proveedores.get(e.proveedorId) ?? null)
              : null,
            planos,
            tareasPartida: tareas.filter(
              (t) => t.partidaId && propias.has(t.partidaId),
            ),
            permisos,
          },
        ];
      }),
    );
  }

  private async vista(u: UsuarioActual, id: string, db: Tx = this.prisma) {
    const r = exigirLector(u);
    const e = await db.encargo.findUniqueOrThrow({
      where: { id },
      include: INCLUDE_ENCARGO,
    });
    const x = await this.extras(u, [e]);
    return vistaPorRol(e, r, x.get(e.id)!);
  }

  /** GET /obras/:obraId/encargos: la obra y sus encargos con la vista del rol. */
  async deObra(u: UsuarioActual, obraId: string) {
    const r = exigirLector(u);
    const obra = await this.acceso.obra(u, obraId);
    const es = await this.prisma.encargo.findMany({
      where: { obraId },
      include: INCLUDE_ENCARGO,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const x = await this.extras(u, es);
    return {
      obra: { id: obra.id, nombre: obra.nombre, estado: obra.estado },
      encargos: es.map((e) => vistaPorRol(e, r, x.get(e.id)!)),
    };
  }

  /** GET /encargos/:id. */
  async detalle(u: UsuarioActual, encargoId: string) {
    const { encargoId: id } = await this.acceso.encargoConObra(u, encargoId);
    return this.vista(u, id);
  }

  /** H2: solo la Arquitecta, proveedor activo; el presupuesto no cambia. */
  async cambiarProveedor(
    u: UsuarioActual,
    encargoId: string,
    c: CambioProveedor,
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    const { encargoId: id, obra } = await this.acceso.encargoConObra(
      u,
      encargoId,
    );
    await this.prisma.$transaction(async (tx) => {
      const e = await bloquearEncargo(tx, id, c.version);
      const prov = await this.proveedores.exigirActivo(tx, c.proveedorId);
      await tx.encargo.update({
        where: { id },
        data: { proveedorId: prov.id, version: { increment: 1 } },
      });
      await this.auditoria.registrar(
        {
          accion: 'ENCARGO_PROVEEDOR_CAMBIADO',
          usuarioId: u.id,
          contexto,
          entidad: 'encargo',
          entidadId: id,
          obraId: obra.id,
          detalle: { antes: e.proveedorId, despues: prov.id },
        },
        tx,
      );
    });
    return this.vista(u, id);
  }

  /** La transición del encargo según la máquina (rol antes que estado). */
  private exigirTransicion(
    u: UsuarioActual,
    estado: Parameters<typeof transicionEncargo>[0],
    accion: Parameters<typeof transicionEncargo>[1],
  ) {
    const t = transicionEncargo(estado, accion, rol(u) ?? 'CLI');
    if (!t.ok) throw new ErrorNegocio(t.error);
    return t.a;
  }

  /**
   * PATCH /encargos/:id/entrega (CA-3.2, CA-3.4, H6): programar o reprogramar
   * con motivo, por la Arquitecta o Administración, con la obra Pendiente de
   * inicio, En curso o Suspendida. Historial con la fecha anterior y la nueva,
   * auditoría y `encargos.entrega-reprogramada` (el cronograma recalcula).
   */
  async reprogramar(
    u: UsuarioActual,
    encargoId: string,
    c: Reprogramacion,
    contexto?: ContextoPeticion,
  ) {
    exigirOperador(u);
    const { encargoId: id, obra } = await this.acceso.encargoConObra(
      u,
      encargoId,
    );
    await this.prisma.$transaction(async (tx) => {
      const estadoObra = await bloquearObraCompartida(tx, obra.id);
      if (!admiteReprogramar(estadoObra))
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'La obra ya no admite cambios en la entrega',
        );
      const e = await bloquearEncargo(tx, id, c.version);
      const a = this.exigirTransicion(u, e.estado, 'REPROGRAMAR');
      const anterior = aDiaONull(e.fechaEntrega);
      await tx.encargo.update({
        where: { id },
        data: {
          fechaEntrega: aFecha(c.fecha),
          franjaDesde: c.desde ?? null,
          franjaHasta: c.hasta ?? null,
          version: { increment: 1 },
        },
      });
      await registrarCambio(tx, id, {
        de: e.estado,
        a,
        fechaAnterior: e.fechaEntrega,
        fechaNueva: aFecha(c.fecha),
        motivo: c.motivo,
        usuarioId: u.id,
      });
      await this.auditoria.registrar(
        {
          accion: 'ENCARGO_ENTREGA_REPROGRAMADA',
          usuarioId: u.id,
          contexto,
          entidad: 'encargo',
          entidadId: id,
          obraId: obra.id,
          detalle: {
            fechaAnterior: anterior,
            fechaNueva: c.fecha,
            desde: c.desde ?? null,
            hasta: c.hasta ?? null,
            motivo: c.motivo,
          },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_ENCARGOS.entregaReprogramada,
        key: claveObraEncargos(obra.id),
        payload: {
          obraId: obra.id,
          encargoId: id,
          fechaAnterior: anterior,
          fechaNueva: c.fecha,
          usuarioId: u.id,
        } satisfies EventoEntregaReprogramada,
      });
    });
    this.outbox.notify();
    return this.vista(u, id);
  }

  /**
   * POST /encargos/:id/recibir (H6): EN_FABRICACION → ENTREGADO con la fecha
   * de hoy o anterior (Argentina); la obra no Cancelada. No habilita cuotas
   * (H8). Auditoría y `encargos.entrega-recibida`.
   */
  async recibir(
    u: UsuarioActual,
    encargoId: string,
    c: Recepcion,
    contexto?: ContextoPeticion,
  ) {
    exigirOperador(u);
    const ahora = this.reloj.ahora();
    const hoy = diaEnArgentina(ahora);
    const fecha = c.fecha ?? hoy;
    if (fecha > hoy)
      throw new ErrorNegocio('VALIDACION', 'fecha: no puede ser futura');
    const { encargoId: id, obra } = await this.acceso.encargoConObra(
      u,
      encargoId,
    );
    await this.prisma.$transaction(async (tx) => {
      const estadoObra = await bloquearObraCompartida(tx, obra.id);
      if (!admiteRecibir(estadoObra))
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'Con la obra cancelada no se recibe la entrega',
        );
      const e = await bloquearEncargo(tx, id, c.version);
      const a = this.exigirTransicion(u, e.estado, 'RECIBIR');
      await tx.encargo.update({
        where: { id },
        data: {
          estado: a,
          entregadoEn: ahora,
          entregadoDia: aFecha(fecha),
          recibidoPor: u.id,
          version: { increment: 1 },
        },
      });
      await registrarCambio(tx, id, {
        de: e.estado,
        a,
        fechaAnterior: e.fechaEntrega,
        fechaNueva: aFecha(fecha),
        usuarioId: u.id,
      });
      await this.auditoria.registrar(
        {
          accion: 'ENCARGO_ENTREGADO',
          usuarioId: u.id,
          contexto,
          entidad: 'encargo',
          entidadId: id,
          obraId: obra.id,
          detalle: { fecha },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_ENCARGOS.entregaRecibida,
        key: claveObraEncargos(obra.id),
        payload: {
          obraId: obra.id,
          encargoId: id,
          usuarioId: u.id,
        } satisfies EventoEncargo,
      });
    });
    this.outbox.notify();
    return this.vista(u, id);
  }

  /**
   * PUT /encargos/:id/instalaciones (CA-3.2, H5): la Arquitecta reemplaza los
   * vínculos manuales. Cada tarea es de la obra y no está cancelada (si no,
   * 422 INSTALACION_INVALIDA) ni vinculada a otro encargo (409). Auditoría y
   * `encargos.instalaciones-cambiadas` (el cronograma recalcula).
   */
  async vincular(
    u: UsuarioActual,
    encargoId: string,
    c: Instalaciones,
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    const { encargoId: id, obra } = await this.acceso.encargoConObra(
      u,
      encargoId,
    );
    await this.prisma.$transaction(async (tx) => {
      const estadoObra = await bloquearObraCompartida(tx, obra.id);
      if (!admiteInstalacion(estadoObra))
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'Con la obra cancelada no se cambia la instalación',
        );
      await bloquearEncargo(tx, id, c.version);
      // T019 (R2): las tareas con FOR UPDATE (en orden) antes de validar; dos
      // PUT en paralelo con la misma tarea se serializan y el segundo ve el
      // vínculo del primero (409), sin chocar con el UNIQUE de tarea_id.
      if (c.tareaIds.length)
        await tx.$executeRaw`
          SELECT 1 FROM tareas WHERE id = ANY(${c.tareaIds}::uuid[])
          ORDER BY id FOR UPDATE`;
      const tareas = c.tareaIds.length
        ? await tx.tarea.findMany({
            where: { id: { in: c.tareaIds } },
            select: {
              id: true,
              obraId: true,
              estado: true,
              instalacionEncargo: { select: { encargoId: true } },
              partida: { select: { estado: true, presupuestoId: true } },
            },
          })
        : [];
      if (
        tareas.length !== c.tareaIds.length ||
        tareas.some((t) => t.obraId !== obra.id || t.estado === 'CANCELADA')
      )
        throw new ErrorNegocio('INSTALACION_INVALIDA');
      if (
        tareas.some(
          (t) => t.instalacionEncargo && t.instalacionEncargo.encargoId !== id,
        ) ||
        (await tareasDePartidaDeOtro(tx, id, tareas)).length
      )
        throw new ErrorNegocio('INSTALACION_EN_OTRO_ENCARGO');
      const antes = await tx.encargoInstalacion.findMany({
        where: { encargoId: id },
        select: { tareaId: true },
      });
      await tx.encargoInstalacion.deleteMany({ where: { encargoId: id } });
      if (c.tareaIds.length)
        await tx.encargoInstalacion.createMany({
          data: c.tareaIds.map((tareaId) => ({
            encargoId: id,
            tareaId,
            vinculadaPor: u.id,
          })),
        });
      await tx.encargo.update({
        where: { id },
        data: { version: { increment: 1 } },
      });
      await this.auditoria.registrar(
        {
          accion: 'ENCARGO_INSTALACIONES',
          usuarioId: u.id,
          contexto,
          entidad: 'encargo',
          entidadId: id,
          obraId: obra.id,
          detalle: {
            antes: antes.map((x) => x.tareaId),
            despues: c.tareaIds,
          },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_ENCARGOS.instalacionesCambiadas,
        key: claveObraEncargos(obra.id),
        payload: {
          obraId: obra.id,
          encargoId: id,
          usuarioId: u.id,
        } satisfies EventoEncargo,
      });
    });
    this.outbox.notify();
    return this.vista(u, id);
  }
}
