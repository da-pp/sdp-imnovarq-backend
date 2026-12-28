import { Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { EVENTOS_INCIDENCIAS, type EventoIncidencia } from '../eventos.js';

/**
 * Consumidor `incidencias-avisos` (plan 015 §6.7). Existe desde que se emite
 * cada tópico (N-031); los emails por criticidad, asignación, resolución,
 * reapertura y cierre de un reclamo llegan con T009. Hasta entonces solo
 * confirma la entrega.
 */
@Injectable()
export class AvisosIncidencias {
  @OnOutboxMessage(EVENTOS_INCIDENCIAS.abierta, {
    consumer: 'incidencias-avisos',
  })
  alAbrir(_e: EventoIncidencia): Promise<void> {
    return Promise.resolve();
  }
}
