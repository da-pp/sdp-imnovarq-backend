import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { tipar } from '../../config/configuracion.module.js';

/**
 * Parámetros de encargos (N-073, como N-063); pasan a parámetros del estudio
 * con la 020.
 */
@Injectable()
export class ParametrosEncargos {
  constructor(private readonly config: ConfigService) {}

  /** Bytes por plano de partida, documento del encargo o comprobante de pago al proveedor. */
  get archivoMaxBytes(): number {
    return tipar(this.config).get('ENCARGOS_ARCHIVO_MAX_BYTES', {
      infer: true,
    });
  }
}
