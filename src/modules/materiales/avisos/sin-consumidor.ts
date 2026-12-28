import { Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { EVENTOS_MATERIALES, type EventoCompraCliente } from '../eventos.js';

/**
 * Constancia de una compra que paga el cliente (CA-3.4). El cargo en su
 * cuenta lo hace la 012 dentro de la transacción de la compra
 * (APROBACION_COMPRA_CLIENTE.cargarCompra, N-052), así que no depende de este
 * evento: queda como constancia y este consumidor solo lo da por recibido,
 * con clave propia para no trabar a nadie (N-022).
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
