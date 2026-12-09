import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import type { Job, Queue } from 'bullmq';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../common/puertos.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import {
  COLA_RECORDATORIOS,
  EVENTOS_CITA,
  type EventoCita,
  type EventoReprogramacion,
  idRecordatorio,
} from './eventos.js';

export type TrabajoRecordatorio = { citaId: string; inicio: string };

const DIA = 24 * 3_600_000;

/**
 * CA-4.3: envía el recordatorio. Vuelve a mirar la cita: si ya no está
 * Agendada en la fecha del trabajo (o el cliente no tiene email), no envía.
 */
@Processor(COLA_RECORDATORIOS)
export class RecordatoriosProcesador extends WorkerHost {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {
    super();
  }

  async process(job: Job<TrabajoRecordatorio>): Promise<void> {
    const cita = await this.prisma.cita.findUnique({
      where: { id: job.data.citaId },
      include: { cliente: { select: { email: true, nombre: true } } },
    });
    if (
      !cita ||
      cita.estado !== 'AGENDADA' ||
      cita.inicio.toISOString() !== job.data.inicio ||
      !cita.cliente.email
    )
      return;
    await this.notificador.enviar({
      tipo: 'CITA_RECORDATORIO',
      para: cita.cliente.email,
      datos: {
        citaId: cita.id,
        inicio: cita.inicio.toISOString(),
        lugar: cita.lugar,
        link: cita.link,
        nombre: cita.cliente.nombre,
      },
    });
  }
}

/** Mantiene la cola al día con los eventos de la cita: el recordatorio sigue a la cita. */
@Injectable()
export class RecordatoriosProgramador {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(COLA_RECORDATORIOS)
    private readonly cola: Queue<TrabajoRecordatorio>,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  @OnOutboxMessage(EVENTOS_CITA.agendada, { consumer: 'recordatorios' })
  async agendada({ citaId }: EventoCita): Promise<void> {
    await this.programar(citaId);
  }

  @OnOutboxMessage(EVENTOS_CITA.reprogramada, { consumer: 'recordatorios' })
  async reprogramada({
    citaId,
    nuevaCitaId,
  }: EventoReprogramacion): Promise<void> {
    await this.cola.remove(idRecordatorio(citaId));
    await this.programar(nuevaCitaId);
  }

  @OnOutboxMessage([EVENTOS_CITA.cancelada, EVENTOS_CITA.realizada], {
    consumer: 'recordatorios',
  })
  async terminada({ citaId }: EventoCita): Promise<void> {
    await this.cola.remove(idRecordatorio(citaId));
  }

  /** 24 h antes, si la cita sigue Agendada, el cliente tiene email y todavía falta más de un día. */
  private async programar(citaId: string): Promise<void> {
    const cita = await this.prisma.cita.findUnique({
      where: { id: citaId },
      include: { cliente: { select: { email: true } } },
    });
    if (!cita || cita.estado !== 'AGENDADA' || !cita.cliente.email) return;
    const demora = cita.inicio.getTime() - DIA - this.reloj.ahora().getTime();
    if (demora <= 0) return;
    await this.cola.add(
      'recordatorio',
      { citaId, inicio: cita.inicio.toISOString() },
      {
        jobId: idRecordatorio(citaId),
        delay: demora,
        attempts: 3,
        backoff: { type: 'exponential', delay: 60_000 },
        removeOnComplete: true,
        removeOnFail: 1000,
      },
    );
  }
}
