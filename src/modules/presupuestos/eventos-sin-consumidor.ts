import { Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { EVENTOS_PRESUPUESTO } from './eventos.js';

/**
 * Tópicos de la 003 que todavía nadie consume (los usarán las notificaciones
 * de la 018). Comparten la clave del presupuesto con `aceptado` y
 * `plan-confirmado`, y el relay entrega en orden por clave: sin un consumidor,
 * `visto` se reintentaba hasta agotarse y retenía la aceptación, que es la
 * que crea las cuotas. Este consumidor solo da el mensaje por recibido
 * (N-009, N-022).
 */
@Injectable()
export class EventosPresupuestoSinConsumidor {
  private readonly log = new Logger(EventosPresupuestoSinConsumidor.name);

  @OnOutboxMessage(
    [
      EVENTOS_PRESUPUESTO.visto,
      EVENTOS_PRESUPUESTO.cambiosSolicitados,
      EVENTOS_PRESUPUESTO.vencido,
    ],
    { consumer: 'presupuestos-registro' },
  )
  recibir(e: { presupuestoId: string }): void {
    this.log.debug(`Evento del presupuesto ${e.presupuestoId} recibido`);
  }
}
