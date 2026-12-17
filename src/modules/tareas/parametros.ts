import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { tipar } from '../../config/configuracion.module.js';

/** Parámetros de tareas (como N-010); pasan a parámetros del estudio con la 020. */
@Injectable()
export class ParametrosTareas {
  constructor(private readonly config: ConfigService) {}

  /** CA-3.4: horas corridas sin respuesta antes del recordatorio. */
  get horasRecordatorio(): number {
    return tipar(this.config).get('TAREAS_HORAS_RECORDATORIO', { infer: true });
  }

  /** Spec §6: fotos por entrega. */
  get fotosPorEntrega(): number {
    return tipar(this.config).get('TAREAS_FOTOS_POR_ENTREGA', { infer: true });
  }

  /** Spec §6: bytes por foto. */
  get fotoMaxBytes(): number {
    return tipar(this.config).get('TAREAS_FOTO_MAX_BYTES', { infer: true });
  }
}
