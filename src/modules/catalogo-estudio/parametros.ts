import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { tipar } from '../../config/configuracion.module.js';

/**
 * Parámetros del catálogo del estudio (N-063, como N-010); pasan a parámetros
 * del estudio con la 020.
 */
@Injectable()
export class ParametrosCatalogoEstudio {
  constructor(private readonly config: ConfigService) {}

  /** Bytes por foto de producto, comprobante o recibo de una venta. */
  get archivoMaxBytes(): number {
    return tipar(this.config).get('TERMINACIONES_ARCHIVO_MAX_BYTES', {
      infer: true,
    });
  }
}
