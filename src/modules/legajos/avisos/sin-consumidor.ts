import { Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import {
  EVENTOS_LEGAJOS,
  type EventoCbuResuelto,
  type EventoCbuSolicitado,
} from '../eventos.js';

/**
 * Consumidor provisorio de los eventos de CBU (T018): los emails de §6.6 los
 * manda `legajos-avisos` en la T021, que reemplaza esta clase (mismo nombre de
 * consumidor). Sin consumidor, el outbox no entrega y traba la clave del legajo.
 */
@Injectable()
export class AvisosCbuSinConsumidor {
  private readonly log = new Logger(AvisosCbuSinConsumidor.name);

  @OnOutboxMessage(EVENTOS_LEGAJOS.cbuSolicitado, {
    consumer: 'legajos-avisos',
  })
  solicitado(e: EventoCbuSolicitado): void {
    this.log.debug(`Cambio de CBU ${e.cambioId} pendiente`);
  }

  @OnOutboxMessage(EVENTOS_LEGAJOS.cbuResuelto, { consumer: 'legajos-avisos' })
  resuelto(e: EventoCbuResuelto): void {
    this.log.debug(`Cambio de CBU ${e.cambioId} ${e.resultado}`);
  }
}
