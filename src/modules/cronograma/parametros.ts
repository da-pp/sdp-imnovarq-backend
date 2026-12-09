import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { tipar } from '../../config/configuracion.module.js';

/** Parámetros del cronograma (como N-010); pasan a parámetros del estudio con la 020. */
@Injectable()
export class ParametrosCronograma {
  constructor(private readonly config: ConfigService) {}

  /** CA-11.1: días hábiles antes del fin en que se avisa "por vencer". */
  get diasPorVencer(): number {
    return tipar(this.config).get('CRONOGRAMA_DIAS_POR_VENCER', {
      infer: true,
    });
  }

  /** Hora del barrido diario de alertas, en Argentina. */
  get horaAlertas(): number {
    return tipar(this.config).get('CRONOGRAMA_HORA_ALERTAS', { infer: true });
  }
}
