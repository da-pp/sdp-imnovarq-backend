import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { OnOutboxMessage, Outbox } from '@nestjs/outbox';
import type { Queue } from 'bullmq';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
  type TipoMensaje,
} from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import { actor, type UsuarioActual } from '../../auth/sesion-actual.js';
import { cargar, codigoDe } from '../carga.js';
import { DocumentoService } from '../envio/documento.service.js';
import { Enlaces } from '../envio/enlace.js';
import {
  type TrabajoPresupuesto,
  TrabajosPresupuesto,
} from '../envio/trabajos.processor.js';
import {
  COLA_PRESUPUESTOS,
  EVENTOS_PRESUPUESTO,
  idTrabajo,
} from '../eventos.js';
import { preciosActuales } from '../precios.js';
import { PresupuestosService } from '../presupuestos.service.js';
import {
  VersionesService,
  yaTieneNueva,
} from '../versiones/versiones.service.js';

type Tx = Prisma.TransactionClient;

const DIA_MS = 24 * 60 * 60 * 1000;
/** Sin respuesta del cliente: lo que vence (CA-17.1). */
const SIN_RESPUESTA = ['ENVIADO', 'VISTO'] as const;
/** CA-18.1. */
const ANULABLES = ['BORRADOR', 'ENVIADO', 'VISTO'];

/**
 * Vigencia (RF-17, RF-18, CA-13.2): el reloj manda. Un job vence a la hora
 * exacta y otro recuerda 2 días antes; además cualquier lectura o acción
 * posterior a `venceEn` lo vence. Cada job vuelve a comprobar estado y hora.
 */
@Injectable()
export class VigenciaService implements OnModuleInit {
  private readonly logger = new Logger(VigenciaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly outbox: Outbox<Tx>,
    private readonly presupuestos: PresupuestosService,
    private readonly versiones: VersionesService,
    private readonly documentos: DocumentoService,
    private readonly enlaces: Enlaces,
    private readonly trabajos: TrabajosPresupuesto,
    @InjectQueue(COLA_PRESUPUESTOS)
    private readonly cola: Queue<TrabajoPresupuesto>,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  onModuleInit() {
    this.trabajos.otros.set('recordatorio', (j) =>
      this.recordar(j.data.presupuestoId),
    );
    this.trabajos.otros.set('vencimiento', async (j) => {
      await this.vencerSiCorresponde(j.data.presupuestoId);
    });
  }

  // ─── Jobs ─────────────────────────────────────────────────────────────

  @OnOutboxMessage(EVENTOS_PRESUPUESTO.enviado, {
    consumer: 'presupuestos-vigencia',
  })
  async programar(e: { presupuestoId: string }) {
    const p = await this.prisma.presupuesto.findUnique({
      where: { id: e.presupuestoId },
      select: { venceEn: true },
    });
    if (!p?.venceEn) return;
    const falta = p.venceEn.getTime() - this.reloj.ahora().getTime();
    const opciones = {
      attempts: 3,
      backoff: { type: 'exponential', delay: 10_000 },
      removeOnComplete: true,
      removeOnFail: 1000,
    };
    const datos = { presupuestoId: e.presupuestoId };
    await this.cola.add('recordatorio', datos, {
      ...opciones,
      jobId: idTrabajo.recordatorio(e.presupuestoId),
      delay: Math.max(0, falta - 2 * DIA_MS),
    });
    await this.cola.add('vencimiento', datos, {
      ...opciones,
      jobId: idTrabajo.vencimiento(e.presupuestoId),
      delay: Math.max(0, falta),
    });
  }

  /** CA-13.2: recordatorio al cliente; si no lo abrió, aviso a la Arquitecta. */
  async recordar(presupuestoId: string) {
    await this.vencerSiCorresponde(presupuestoId);
    const p = await this.prisma.presupuesto.findUnique({
      where: { id: presupuestoId },
      include: {
        cliente: { select: { email: true, nombre: true } },
        siguiente: { select: { id: true } },
        _count: { select: { aperturas: true } },
      },
    });
    if (
      !p ||
      !(SIN_RESPUESTA as readonly string[]).includes(p.estado) ||
      p.siguiente
    )
      return;
    if (p.cliente.email)
      await this.notificador.enviar({
        tipo: 'PRESUPUESTO_RECORDATORIO',
        para: p.cliente.email,
        datos: {
          presupuestoId: p.id,
          codigo: codigoDe(p),
          nombre: p.cliente.nombre,
          venceEn: p.venceEn?.toISOString(),
          link: this.enlaces.deCifrado(p.tokenCifrado),
        },
      });
    if (!p._count.aperturas)
      await this.avisarArquitecta('PRESUPUESTO_NO_ABIERTO', p);
  }

  /**
   * Pasada la vigencia sin respuesta, Vencido: transición condicionada, así
   * que aceptar y vencer a la vez no se pisan. Devuelve si lo venció ahora.
   */
  async vencerSiCorresponde(presupuestoId: string): Promise<boolean> {
    const ahora = this.reloj.ahora();
    const p = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.presupuesto.updateMany({
        where: {
          id: presupuestoId,
          estado: { in: [...SIN_RESPUESTA] },
          venceEn: { lte: ahora },
        },
        data: { estado: 'VENCIDO' },
      });
      if (!count) return null;
      const p = await tx.presupuesto.findUniqueOrThrow({
        where: { id: presupuestoId },
        select: {
          id: true,
          numero: true,
          version: true,
          siguiente: { select: { id: true } },
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'PRESUPUESTO_VENCIDO',
          usuarioId: null,
          entidad: 'presupuesto',
          entidadId: presupuestoId,
          detalle: { version: p.version },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_PRESUPUESTO.vencido,
        key: presupuestoId,
        payload: { presupuestoId, version: p.version },
      });
      return p;
    });
    if (!p) return false;
    this.outbox.notify();
    await this.cola.remove(idTrabajo.recordatorio(presupuestoId));
    // Reemplazada por una versión nueva, el aviso no sirve: la vigente es otra.
    if (!p.siguiente) await this.avisarArquitecta('PRESUPUESTO_VENCIDO', p);
    return true;
  }

  // ─── Acciones de la Arquitecta ────────────────────────────────────────

  /** CA-18.1: con motivo, desde Borrador, Enviado o Visto; el link deja de aceptar. */
  async anular(id: string, motivo: string, u: UsuarioActual) {
    await this.vencerSiCorresponde(id);
    const vista = await this.prisma.$transaction(async (tx) => {
      const [fila] = await tx.$queryRaw<{ estado: string }[]>`
        SELECT estado::text FROM presupuestos WHERE id = ${id}::uuid FOR UPDATE`;
      if (!fila) throw new ErrorNegocio('NO_ENCONTRADO');
      if (!ANULABLES.includes(fila.estado))
        throw new ErrorNegocio('TRANSICION_INVALIDA');
      await tx.presupuesto.update({
        where: { id },
        data: { estado: 'ANULADO', motivoAnulacion: motivo },
      });
      await this.auditoria.registrar(
        {
          accion: 'PRESUPUESTO_ANULADO',
          usuarioId: actor(u),
          entidad: 'presupuesto',
          entidadId: id,
          detalle: { antes: fila.estado, motivo },
        },
        tx,
      );
      return this.presupuestos.vista(id, tx);
    });
    await this.quitarTrabajos(id);
    return vista;
  }

  /**
   * CA-17.2, CA-19.2: versión nueva en Borrador a precios actuales del
   * catálogo, de un vencido o de las partidas pendientes vencidas de un
   * encargo aceptado en parte.
   */
  async regenerar(id: string, u: UsuarioActual) {
    await this.vencerSiCorresponde(id);
    const ahora = this.reloj.ahora();
    return this.prisma
      .$transaction(async (tx) => {
        const [fila] = await tx.$queryRaw<{ estado: string }[]>`
          SELECT estado::text FROM presupuestos WHERE id = ${id}::uuid FOR UPDATE`;
        if (!fila) throw new ErrorNegocio('NO_ENCONTRADO');
        const o = await cargar(tx, id);
        const vencidas = o.partidas
          .filter(
            (x) => x.estado === 'PENDIENTE' && x.venceEn && x.venceEn <= ahora,
          )
          .map((x) => x.id);
        const regenerable =
          fila.estado === 'VENCIDO' ||
          (fila.estado === 'ACEPTADO' && vencidas.length > 0);
        if (!regenerable || o.siguiente)
          throw new ErrorNegocio('TRANSICION_INVALIDA');
        const nueva = await this.versiones.crearVersion(
          tx,
          o,
          fila.estado === 'ACEPTADO' ? { partidas: vencidas } : {},
        );
        await preciosActuales(tx, nueva.id);
        await this.auditoria.registrar(
          {
            accion: 'PRESUPUESTO_REGENERADO',
            usuarioId: actor(u),
            entidad: 'presupuesto',
            entidadId: nueva.id,
            detalle: { anterior: o.id, version: nueva.version },
          },
          tx,
        );
        return this.presupuestos.vista(nueva.id, tx);
      })
      .catch(yaTieneNueva);
  }

  private async quitarTrabajos(id: string) {
    await this.cola.remove(idTrabajo.recordatorio(id));
    await this.cola.remove(idTrabajo.vencimiento(id));
  }

  private async avisarArquitecta(
    tipo: TipoMensaje,
    p: { id: string; numero: string; version: number },
  ) {
    const a = await this.documentos.firma();
    if (!a) return;
    try {
      await this.notificador.enviar({
        tipo,
        para: a.email,
        datos: { presupuestoId: p.id, codigo: codigoDe(p) },
      });
    } catch (e) {
      this.logger.error(`No se pudo avisar ${tipo} del presupuesto ${p.id}`, e);
    }
  }
}
