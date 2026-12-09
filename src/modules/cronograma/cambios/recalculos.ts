import { Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { EVENTOS_OBRAS } from '../../obras/eventos.js';
import { CambiosCronograma, MOTIVOS_CLIENTE } from './cambios.service.js';

/** Recálculos por causas fuera del Gantt (RF-2, CA-1.7). */
@Injectable()
export class RecalculosExternos {
  private readonly log = new Logger(RecalculosExternos.name);

  constructor(private readonly cambios: CambiosCronograma) {}

  /** Horarios permitidos o franjas de ruido de la ficha (CA-2.3). */
  @OnOutboxMessage(EVENTOS_OBRAS.fichaHorariosCambiados, {
    consumer: 'cronograma',
  })
  async alCambiarHorarios({ obraId }: { obraId: string }): Promise<void> {
    const r = await this.cambios.recalcular(obraId, MOTIVOS_CLIENTE.EXTERNO);
    if (r?.resultado.conflictos.length)
      this.log.warn(
        `La obra ${obraId} quedó con conflictos de contratista tras cambiar la ficha`,
      );
  }
}
