import { Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { EVENTOS_MATERIALES, type EventoCompraCliente } from '../eventos.js';

/**
 * Constancia de una compra que paga el cliente (CA-3.4): el cargo en su
 * cuenta es de la 012, que sumará su consumidor. Mientras tanto este solo da
 * el mensaje por recibido, con clave propia para no trabar a nadie (N-022).
 */
@Injectable()
export class EventosMaterialesSinConsumidor {
  private readonly log = new Logger(EventosMaterialesSinConsumidor.name);

  @OnOutboxMessage(EVENTOS_MATERIALES.compraClienteRegistrada, {
    consumer: 'materiales-registro',
  })
  recibir(e: EventoCompraCliente): void {
    this.log.debug(`Compra ${e.compraId} que paga el cliente registrada`);
  }
}
