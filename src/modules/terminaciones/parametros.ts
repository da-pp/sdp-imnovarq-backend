import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { tipar } from '../../config/configuracion.module.js';

/**
 * Parámetros de terminaciones (N-063, como N-010); pasan a parámetros del
 * estudio con la 020.
 */
@Injectable()
export class ParametrosTerminaciones {
  constructor(private readonly config: ConfigService) {}

  /** Días antes de la fecha límite en que se recuerda la selección (H12). */
  get diasRecordatorio(): number {
    return tipar(this.config).get('TERMINACIONES_DIAS_RECORDATORIO', {
      infer: true,
    });
  }

  /** Bytes por foto de una opción libre. */
  get archivoMaxBytes(): number {
    return tipar(this.config).get('TERMINACIONES_ARCHIVO_MAX_BYTES', {
      infer: true,
    });
  }
}
