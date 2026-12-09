import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  type OutboxDeadLetteredEvent,
  OutboxDeadLetters,
  OutboxEvents,
  OutboxNoHandlerError,
} from '@nestjs/outbox';
import type { Subscription } from 'rxjs';
import { NOTIFICADOR, type NotificadorPort } from '../common/puertos.js';
import { AuditoriaService } from '../modules/auditoria/auditoria.service.js';
import { PrismaService } from './prisma.service.js';

/**
 * Si el descarte es de un evento que alguien consume. Los tópicos que todavía
 * no tienen consumidor (los de obras, `cobros.adicional-validado`) terminan
 * descartados con OutboxNoHandlerError a propósito: no son una falla.
 */
export function esFallaDeConsumidor(error: unknown): boolean {
  return !(
    error instanceof OutboxNoHandlerError ||
    (error instanceof Error && error.name === 'OutboxNoHandlerError')
  );
}

const textoDeError = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).slice(0, 500);

/**
 * N-009: un evento que agotó los reintentos (o se rechazó) ya no se procesa
 * solo, y puede ser la seña que crea la obra. Queda auditado y se avisa por
 * email a Sistema, con el comando para reprocesarlo.
 */
@Injectable()
export class VigiaDescartes implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(VigiaDescartes.name);
  private suscripcion?: Subscription;

  constructor(
    private readonly eventos: OutboxEvents,
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  onModuleInit(): void {
    this.suscripcion = this.eventos.events$.subscribe((e) => {
      if (e.type === 'dead-lettered' && esFallaDeConsumidor(e.error))
        void this.avisar(e).catch((error: unknown) =>
          this.log.error(
            `No se pudo avisar el descarte ${e.message.id}: ${textoDeError(error)}`,
          ),
        );
    });
  }

  onModuleDestroy(): void {
    this.suscripcion?.unsubscribe();
  }

  async avisar(e: OutboxDeadLetteredEvent): Promise<void> {
    const { message } = e;
    const datos = {
      id: message.id,
      topico: message.topic,
      clave: message.key ?? null,
      motivo: e.reason,
      intentos: e.attempt,
      error: textoDeError(e.error),
      comando: `npm run outbox:reprocesar -- --id ${message.id}`,
    };
    this.log.warn(
      `Evento descartado: ${message.topic} ${message.id} (${datos.error})`,
    );
    await this.auditoria.registrar({
      accion: 'EVENTO_DESCARTADO',
      entidad: 'outbox',
      entidadId: message.id,
      detalle: datos,
    });
    const sistema = await this.prisma.usuario.findMany({
      where: { perfil: 'SISTEMA', estado: 'ACTIVA' },
      select: { email: true },
    });
    for (const s of sistema)
      await this.notificador.enviar({
        tipo: 'EVENTO_DESCARTADO',
        para: s.email,
        datos,
      });
  }
}

/** N-009: vuelve a encolar descartados; los consumidores no repiten trabajo. */
@Injectable()
export class ReprocesoDescartes {
  constructor(private readonly descartes: OutboxDeadLetters) {}

  async reprocesar(f: { topico?: string; ids?: string[] }): Promise<number> {
    if (!f.topico && !f.ids?.length)
      throw new Error('Indicá un tópico o id a reprocesar');
    return this.descartes.requeue({
      ...(f.topico ? { topic: f.topico } : {}),
      ...(f.ids?.length ? { ids: f.ids } : {}),
    });
  }
}
