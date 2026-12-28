import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { tipar } from '../../config/configuracion.module.js';

/** Parámetros de materiales (como N-010); pasan a parámetros del estudio con la 020. */
@Injectable()
export class ParametrosMateriales {
  constructor(private readonly config: ConfigService) {}

  /** Bytes por foto de recepción, comprobante o factura. */
  get archivoMaxBytes(): number {
    return tipar(this.config).get('MATERIALES_ARCHIVO_MAX_BYTES', {
      infer: true,
    });
  }

  /** Fotos por recepción (CA-4.1). */
  get fotosPorRecepcion(): number {
    return tipar(this.config).get('MATERIALES_FOTOS_POR_RECEPCION', {
      infer: true,
    });
  }
}
