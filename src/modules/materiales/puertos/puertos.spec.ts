import { describe, expect, it } from 'vitest';
import {
  AprobacionCompraClienteNula,
  type AprobacionCompraClientePort,
} from './puertos.js';

describe('puertos nulos de materiales (009)', () => {
  it('APROBACION_COMPRA_CLIENTE: sin la 012 no exige aprobación', async () => {
    const p: AprobacionCompraClientePort = new AprobacionCompraClienteNula();
    await expect(
      p.exigirAprobacion('o-1', '999999999.00', 'ARS'),
    ).resolves.toBeUndefined();
  });
});
