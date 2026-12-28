import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { hoyEnArgentina } from '../../cobros/disparadores/fechas.js';
import {
  type EventoEntrega,
  EVENTOS_QUE_RECALCULAN,
} from '../../materiales/eventos.js';
import {
  EVENTOS_ENCARGO_QUE_RECALCULAN,
  type EventoEncargo,
} from '../../encargos/eventos.js';
import { EVENTOS_OBRAS } from '../../obras/eventos.js';
import { computarBloqueos } from '../../tareas/bloqueos.js';
import { EVENTOS_TAREAS, type EventoTarea } from '../../tareas/eventos.js';
import { AlertasCronograma } from '../alertas/alertas.service.js';
import { aDia } from '../dias.js';
import { CambiosCronograma, MOTIVOS_CLIENTE } from './cambios.service.js';

/** Recálculos por causas fuera del Gantt (RF-2, CA-1.7). */
@Injectable()
export class RecalculosExternos {
  private readonly logger = new Logger('RecalculosCronograma');

  constructor(
    private readonly cambios: CambiosCronograma,
    private readonly alertas: AlertasCronograma,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** Horarios permitidos o franjas de ruido de la ficha (CA-2.3). */
  @OnOutboxMessage(EVENTOS_OBRAS.fichaHorariosCambiados, {
    consumer: 'cronograma',
  })
  async alCambiarHorarios({ obraId }: { obraId: string }): Promise<void> {
    const r = await this.cambios.recalcular(obraId, MOTIVOS_CLIENTE.EXTERNO);
    if (r) await this.alertas.avisarConflictos(obraId, r.resultado.conflictos);
  }

  /**
   * 007 CA-8.3 y CA-8.4: al bloquear o desbloquear, suma las horas perdidas
   * que falten y recalcula; las sucesoras se corren. También lo usa el job
   * horario de tareas para los bloqueos que siguen abiertos.
   */
  async porBloqueos(obraId: string): Promise<void> {
    const hoy = aDia(hoyEnArgentina(this.reloj.ahora()));
    const r = await this.cambios.recalcular(
      obraId,
      MOTIVOS_CLIENTE.BLOQUEO,
      (tx) => computarBloqueos(tx, obraId, hoy).then(() => undefined),
    );
    if (r) await this.alertas.avisarConflictos(obraId, r.resultado.conflictos);
  }

  /**
   * 009 CA-5.1: una entrega programada, reprogramada, recibida o cancelada
   * cambia el primer día posible de sus tareas; las sucesoras se corren y
   * los avisos salen por tareas-movidas (007) y fin-cambiado (006).
   */
  @OnOutboxMessage([...EVENTOS_QUE_RECALCULAN], { consumer: 'cronograma' })
  async alCambiarEntrega({ obraId }: EventoEntrega): Promise<void> {
    const r = await this.cambios.recalcular(obraId, MOTIVOS_CLIENTE.ENTREGA);
    if (!r) {
      // Obra suspendida o sin cronograma: no se recalcula (009 T030).
      this.logger.warn(`Entrega sin recálculo: obra ${obraId} no recalculable`);
      return;
    }
    await this.alertas.avisarConflictos(obraId, r.resultado.conflictos);
  }

  /**
   * 014 CA-3.3 y CA-3.4: activar un encargo, reprogramar o recibir su entrega
   * o cambiar su instalación mueve el primer día de las tareas de instalación;
   * las sucesoras se corren y los avisos salen como un atraso de la 009.
   */
  @OnOutboxMessage([...EVENTOS_ENCARGO_QUE_RECALCULAN], {
    consumer: 'cronograma',
  })
  async alCambiarEncargo({ obraId }: EventoEncargo): Promise<void> {
    const r = await this.cambios.recalcular(obraId, MOTIVOS_CLIENTE.ENCARGO);
    if (!r) {
      // Obra suspendida o sin cronograma todavía: la generación ya ve el puerto.
      this.logger.warn(`Encargo sin recálculo: obra ${obraId} no recalculable`);
      return;
    }
    await this.alertas.avisarConflictos(obraId, r.resultado.conflictos);
  }

  @OnOutboxMessage(EVENTOS_TAREAS.bloqueada, { consumer: 'cronograma' })
  async alBloquear({ obraId }: EventoTarea): Promise<void> {
    await this.porBloqueos(obraId);
  }

  @OnOutboxMessage(EVENTOS_TAREAS.desbloqueada, { consumer: 'cronograma' })
  async alDesbloquear({ obraId }: EventoTarea): Promise<void> {
    await this.porBloqueos(obraId);
  }
}
