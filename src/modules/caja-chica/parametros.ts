import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { tipar } from '../../config/configuracion.module.js';

/** Parámetros de caja chica (como N-010); pasan a parámetros del estudio con la 020. */
@Injectable()
export class ParametrosCajaChica {
  constructor(private readonly config: ConfigService) {}

  /** Bytes por recibo o comprobante. */
  get archivoMaxBytes(): number {
    return tipar(this.config).get('CAJA_CHICA_ARCHIVO_MAX_BYTES', {
      infer: true,
    });
  }
}
