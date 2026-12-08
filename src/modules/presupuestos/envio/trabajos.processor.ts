import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import type { Job, Queue } from 'bullmq';
import {
  COLA_PRESUPUESTOS,
  EVENTOS_PRESUPUESTO,
  idTrabajo,
} from '../eventos.js';
import { DocumentoService } from './documento.service.js';

export type TrabajoPresupuesto = {
  presupuestoId: string;
  usuarioId?: string;
  aceptacionId?: string;
};

/** Trabajos de la cola de presupuestos (los de vigencia se suman en T029). */
@Processor(COLA_PRESUPUESTOS)
export class TrabajosPresupuesto extends WorkerHost {
  private readonly logger = new Logger(TrabajosPresupuesto.name);
  /** Lo registra la vigencia (T029) para recordatorios y vencimientos. */
  otros = new Map<string, (job: Job<TrabajoPresupuesto>) => Promise<void>>();

  constructor(private readonly documentos: DocumentoService) {
    super();
  }

  async process(job: Job<TrabajoPresupuesto>): Promise<void> {
    if (job.name === 'pdf')
      return this.documentos.archivar(
        job.data.presupuestoId,
        job.data.usuarioId!,
      );
    if (job.name === 'constancia')
      return this.documentos.constancia(job.data.aceptacionId!);
    const otro = this.otros.get(job.name);
    if (otro) return otro(job);
    this.logger.warn(`Trabajo desconocido: ${job.name}`);
  }
}

/** Al enviarse, el PDF se genera fuera del pedido (worker, CA-12.1). */
@Injectable()
export class ProgramadorPdf {
  constructor(
    @InjectQueue(COLA_PRESUPUESTOS)
    private readonly cola: Queue<TrabajoPresupuesto>,
  ) {}

  @OnOutboxMessage(EVENTOS_PRESUPUESTO.enviado, {
    consumer: 'presupuestos-pdf',
  })
  async enviado(e: { presupuestoId: string; usuarioId: string }) {
    await this.cola.add(
      'pdf',
      { presupuestoId: e.presupuestoId, usuarioId: e.usuarioId },
      {
        jobId: idTrabajo.pdf(e.presupuestoId),
        attempts: 3,
        backoff: { type: 'exponential', delay: 10_000 },
        removeOnComplete: true,
        removeOnFail: 1000,
      },
    );
  }
}

/** Al aceptarse, la constancia en PDF (CA-15.3). */
@Injectable()
export class ProgramadorConstancia {
  constructor(
    @InjectQueue(COLA_PRESUPUESTOS)
    private readonly cola: Queue<TrabajoPresupuesto>,
  ) {}

  @OnOutboxMessage(EVENTOS_PRESUPUESTO.aceptado, {
    consumer: 'presupuestos-constancia',
  })
  async aceptado(e: { presupuestoId: string; aceptacionId: string }) {
    await this.cola.add(
      'constancia',
      { presupuestoId: e.presupuestoId, aceptacionId: e.aceptacionId },
      {
        jobId: `constancia-${e.aceptacionId}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 10_000 },
        removeOnComplete: true,
        removeOnFail: 1000,
      },
    );
  }
}
