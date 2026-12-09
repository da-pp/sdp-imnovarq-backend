import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage, Outbox } from '@nestjs/outbox';
import type { Job, Queue } from 'bullmq';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import {
  ALMACENAMIENTO,
  type AlmacenamientoPort,
  RELOJ,
  type RelojPort,
} from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { GeneradorPdf } from '../../../workers/pdf/generador-pdf.js';
import { plantillaRecibo } from '../../../workers/pdf/plantillas/recibo-oscura.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { DocumentoService } from '../../presupuestos/envio/documento.service.js';
import { AccesoCobros } from '../acceso.js';
import { COLA_COBROS, EVENTOS_COBROS } from '../eventos.js';
import { type EventoRecibo, RegistroPagos } from '../pagos/registro.js';
import { vistaRecibo } from '../vistas.js';

type Tx = Prisma.TransactionClient;

const incluirTodo = {
  pago: {
    include: {
      cuota: {
        include: {
          presupuesto: {
            select: {
              objeto: true,
              direccion: true,
              clienteId: true,
              cliente: {
                select: { nombre: true, apellido: true, razonSocial: true },
              },
            },
          },
        },
      },
    },
  },
} as const;

/** Recibos internos (RF-5): PDF en segundo plano, inmutables, anulación con reemisión. */
@Injectable()
export class RecibosService {
  private readonly log = new Logger(RecibosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly registro: RegistroPagos,
    private readonly acceso: AccesoCobros,
    private readonly archivos: ArchivosService,
    private readonly auditoria: AuditoriaService,
    private readonly generador: GeneradorPdf,
    private readonly documentos: DocumentoService,
    @Inject(ALMACENAMIENTO) private readonly almacenamiento: AlmacenamientoPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    @InjectQueue(COLA_COBROS) private readonly cola: Queue,
  ) {}

  /** El PDF se arma fuera de la transacción del pago (worker, como en la 003). */
  @OnOutboxMessage(EVENTOS_COBROS.reciboEmitido, { consumer: 'cobros-recibos' })
  async programar({ reciboId }: EventoRecibo): Promise<void> {
    await this.cola.add(
      'recibo-pdf',
      { reciboId },
      {
        jobId: `recibo-pdf-${reciboId}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 10_000 },
        removeOnComplete: true,
        removeOnFail: 1000,
      },
    );
  }

  /** CA-5.1 y CA-5.2: con la plantilla del estudio (la elección llega con la 020). */
  async renderizar(reciboId: string): Promise<Buffer> {
    const r = await this.prisma.recibo.findUniqueOrThrow({
      where: { id: reciboId },
      include: incluirTodo,
    });
    const anterior = await this.prisma.recibo.findUnique({
      where: { reemplazadoPorId: reciboId },
      select: { numero: true },
    });
    const { cuota } = r.pago;
    const { cliente, objeto, direccion } = cuota.presupuesto;
    const html = plantillaRecibo({
      numero: r.numero,
      emitidoEn: r.createdAt,
      cliente:
        cliente.razonSocial ?? `${cliente.nombre} ${cliente.apellido}`.trim(),
      obra: [objeto, direccion].filter(Boolean).join(' — '),
      concepto: `Cuota ${cuota.numero}: ${cuota.concepto}`,
      monto: r.pago.monto.toFixed(2),
      moneda: r.pago.moneda,
      medio: r.pago.medio,
      fechaAcreditacion: r.pago.fechaAcreditacion,
      ...(await this.documentos.firmante()),
      reemplazaA: anterior?.numero,
    });
    return Buffer.from(await this.generador.generar(html));
  }

  /** CA-5.3: archivado con los comprobantes del cliente; idempotente. */
  async archivar(reciboId: string): Promise<void> {
    const r = await this.prisma.recibo.findUnique({ where: { id: reciboId } });
    if (!r || r.pdfKey) return;
    const archivo = await this.archivos.registrar({
      entidad: 'recibo',
      entidadId: reciboId,
      nombre: `${r.numero}.pdf`,
      mime: 'application/pdf',
      contenido: await this.renderizar(reciboId),
      subidoPorId: r.emitidoPorId,
    });
    await this.prisma.recibo.update({
      where: { id: reciboId },
      data: { pdfKey: archivo.storageKey },
    });
  }

  /** Recibos con el mismo alcance que las cuotas; el cliente, los suyos. */
  async listar(u: UsuarioActual, f: { cuotaId?: string }) {
    const propias =
      u.perfil === 'CLIENTE' || u.perfil === 'CONTACTO'
        ? await this.acceso.propias(u)
        : undefined;
    const filas = await this.prisma.recibo.findMany({
      where: {
        pago: {
          cuotaId: f.cuotaId,
          ...(propias && {
            cuota: { presupuesto: { clienteId: { in: propias } } },
          }),
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 500,
    });
    return filas.map(vistaRecibo);
  }

  /** El PDF archivado; mientras el worker lo genera, se arma en el momento. */
  async pdf(u: UsuarioActual, reciboId: string) {
    const r = await this.prisma.recibo.findUnique({
      where: { id: reciboId },
      include: { pago: { select: { cuotaId: true } } },
    });
    if (!r) throw new ErrorNegocio('NO_ENCONTRADO');
    await this.acceso.cuota(u, r.pago.cuotaId);
    return {
      nombre: `${r.numero}.pdf`,
      contenido: r.pdfKey
        ? await this.almacenamiento.descargar(r.pdfKey)
        : await this.renderizar(reciboId),
    };
  }

  /**
   * CA-5.4: un recibo no se edita. Se anula con motivo y se emite otro por
   * el mismo pago, con número nuevo, que indica a cuál reemplaza.
   */
  async anular(u: UsuarioActual, reciboId: string, motivo: string) {
    const res = await this.prisma.$transaction(async (tx) => {
      const [fila] = await tx.$queryRaw<{ estado: string }[]>`
        SELECT estado::text FROM recibos WHERE id = ${reciboId}::uuid FOR UPDATE`;
      if (!fila) throw new ErrorNegocio('NO_ENCONTRADO');
      if (fila.estado !== 'EMITIDO') throw new ErrorNegocio('RECIBO_ANULADO');
      const actual = await tx.recibo.findUniqueOrThrow({
        where: { id: reciboId },
        include: { pago: { select: { cuota: { select: { obraId: true } } } } },
      });
      const ahora = this.reloj.ahora();
      const nuevo = await this.registro.emitirRecibo(tx, {
        pagoId: actual.pagoId,
        emitidoPorId: u.id,
        ahora,
      });
      const anulado = await tx.recibo.update({
        where: { id: reciboId },
        data: {
          estado: 'ANULADO',
          motivoAnulacion: motivo,
          anuladoEn: ahora,
          anuladoPorId: u.id,
          reemplazadoPorId: nuevo.id,
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'RECIBO_ANULADO',
          usuarioId: u.id,
          entidad: 'recibo',
          entidadId: reciboId,
          obraId: actual.pago.cuota.obraId ?? undefined,
          detalle: {
            numero: actual.numero,
            motivo,
            reemplazadoPor: nuevo.numero,
          },
        },
        tx,
      );
      return { anulado: vistaRecibo(anulado), nuevo: vistaRecibo(nuevo) };
    });
    this.outbox.notify();
    return res;
  }
}

/** Trabajos de la cola de cobros: el PDF del recibo (el barrido diario, con T023). */
@Processor(COLA_COBROS)
export class TrabajosCobros extends WorkerHost {
  private readonly logger = new Logger(TrabajosCobros.name);
  /** Otros trabajos de la cola (barrido diario, T023). */
  otros = new Map<string, (job: Job) => Promise<void>>();

  constructor(private readonly recibos: RecibosService) {
    super();
  }

  async process(job: Job<{ reciboId?: string }>): Promise<void> {
    if (job.name === 'recibo-pdf')
      return this.recibos.archivar(job.data.reciboId!);
    const otro = this.otros.get(job.name);
    if (otro) return otro(job);
    this.logger.warn(`Trabajo desconocido: ${job.name}`);
  }
}
