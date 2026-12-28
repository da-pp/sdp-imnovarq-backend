import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { tipar } from '../../config/configuracion.module.js';

/** Parámetros de legajos y pagos a contratistas (como N-010); pasan a la 020. */
@Injectable()
export class ParametrosLegajos {
  constructor(private readonly config: ConfigService) {}

  /** Bytes por foto, documento o comprobante. */
  get archivoMaxBytes(): number {
    return tipar(this.config).get('LEGAJOS_ARCHIVO_MAX_BYTES', {
      infer: true,
    });
  }

  /** Días antes del vencimiento en que se avisa, de mayor a menor (CA-3.1). */
  get diasAviso(): number[] {
    return tipar(this.config).get('LEGAJOS_DIAS_AVISO', { infer: true });
  }
}
