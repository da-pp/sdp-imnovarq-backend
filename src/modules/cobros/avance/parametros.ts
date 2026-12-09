import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { tipar } from '../../../config/configuracion.module.js';

/**
 * Parámetros de cobros (N-010). Hoy salen de la configuración; con la spec
 * 020 los edita el estudio y esta clase los lee de la base.
 */
@Injectable()
export class ParametrosCobros {
  constructor(private readonly config: ConfigService) {}

  async umbralAlertaPct(): Promise<number> {
    return tipar(this.config).get('COBROS_UMBRAL_ALERTA_PCT', {
      infer: true,
    });
  }
}
