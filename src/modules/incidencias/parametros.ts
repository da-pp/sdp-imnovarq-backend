import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { tipar } from '../../config/configuracion.module.js';

/**
 * Parámetros de incidencias (N-083, como N-063); pasan a parámetros del
 * estudio con la 020.
 */
@Injectable()
export class ParametrosIncidencias {
  constructor(private readonly config: ConfigService) {}

  /** Bytes por foto de incidencia o de reclamo (tus `incidencia-foto` y `reclamo-foto`). */
  get fotoMaxBytes(): number {
    return tipar(this.config).get('INCIDENCIAS_FOTO_MAX_BYTES', {
      infer: true,
    });
  }

  /** Fotos por alta o por resolución (H3); fijo en el código hasta la 020. */
  get fotosPorEvento(): number {
    return 10;
  }
}
