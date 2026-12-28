import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { tipar } from '../../config/configuracion.module.js';
import type { Moneda } from '../../generated/prisma/enums.js';

/**
 * Parámetros globales de gastos del cliente (N-054, regla 6, como N-010); pasan
 * a parámetros del estudio con la 020. El umbral y el mínimo por obra van en la
 * cuenta y pisan estos valores (H7).
 */
@Injectable()
export class ParametrosGastosCliente {
  constructor(private readonly config: ConfigService) {}

  /** Umbral de aprobación previa por defecto de la moneda, como texto decimal. */
  umbralPorDefecto(moneda: Moneda): string {
    const c = tipar(this.config);
    return moneda === 'USD'
      ? c.get('GASTOS_CLIENTE_UMBRAL_USD', { infer: true })
      : c.get('GASTOS_CLIENTE_UMBRAL_ARS', { infer: true });
  }

  /** Porcentaje del último depósito validado que fija el mínimo del fondo (H7). */
  get reposicionPct(): number {
    return tipar(this.config).get('GASTOS_CLIENTE_REPOSICION_PCT', {
      infer: true,
    });
  }

  /** Bytes por ticket o comprobante. */
  get archivoMaxBytes(): number {
    return tipar(this.config).get('GASTOS_CLIENTE_ARCHIVO_MAX_BYTES', {
      infer: true,
    });
  }
}
