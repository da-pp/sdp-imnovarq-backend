import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Job, Queue } from 'bullmq';
import type { Mensaje, NotificadorPort } from '../../common/puertos.js';
import { tipar } from '../../config/configuracion.module.js';
import { plantilla } from './plantillas.js';

export const COLA_EMAILS = 'emails';

/** NotificadorPort: encola el email; el envío lo hace el worker con reintentos. */
@Injectable()
export class NotificadorCola implements NotificadorPort {
  constructor(
    @InjectQueue(COLA_EMAILS) private readonly cola: Queue<Mensaje>,
  ) {}

  async enviar(mensaje: Mensaje): Promise<void> {
    await this.cola.add(mensaje.tipo, mensaje, {
      attempts: 5,
      backoff: { type: 'exponential', delay: 10_000 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    });
  }
}

/** Envía por la API HTTP de Resend (D-012). Sin API key (desarrollo) solo lo registra. */
@Processor(COLA_EMAILS)
export class EnvioEmails extends WorkerHost {
  private readonly logger = new Logger(EnvioEmails.name);
  private readonly apiKey?: string;
  private readonly remitente: string;
  private readonly webUrl: string;

  constructor(config: ConfigService) {
    super();
    const c = tipar(config);
    this.apiKey = c.get('RESEND_API_KEY', { infer: true });
    this.remitente =
      c.get('EMAIL_REMITENTE', { infer: true }) ??
      'Innovarq <no-responder@localhost>';
    this.webUrl = c.get('WEB_URL', { infer: true });
  }

  async process(job: Job<Mensaje>): Promise<void> {
    const email = plantilla(job.data, this.webUrl);
    if (!this.apiKey) {
      this.logger.log(
        `[sin RESEND_API_KEY] ${job.data.tipo} para ${job.data.para}: ${email.texto}`,
      );
      return;
    }
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `${job.queueName}-${job.id}`,
      },
      body: JSON.stringify({
        from: this.remitente,
        to: [job.data.para],
        subject: email.asunto,
        html: email.html,
        text: email.texto,
      }),
    });
    if (!res.ok)
      throw new Error(`Resend respondió ${res.status}: ${await res.text()}`);
  }
}
