import { describe, expect, it } from 'vitest';
import { cruzoMinimo, minimoDe, superaUmbral, umbralDe } from './parametros.js';

describe('umbralDe (regla 6, H7: el de la cuenta pisa al global)', () => {
  it.each([
    {
      caso: 'sin umbral por obra usa el global ARS',
      umbral: null,
      porDefecto: '100000',
      a: '100000.00',
    },
    {
      caso: 'sin umbral por obra usa el global USD',
      umbral: null,
      porDefecto: '100',
      a: '100.00',
    },
    {
      caso: 'el umbral por obra pisa al global',
      umbral: '250000.5',
      porDefecto: '100000',
      a: '250000.50',
    },
    { caso: 'aunque sea menor', umbral: '50', porDefecto: '100', a: '50.00' },
  ])('$caso', ({ umbral, porDefecto, a }) => {
    expect(umbralDe({ umbral }, porDefecto)).toBe(a);
  });
});

describe('superaUmbral (H3: estricto)', () => {
  it.each([
    ['100000', '100000', false],
    ['100000.00', '100000', false],
    ['100000.01', '100000', true],
    ['99999.99', '100000', false],
    ['100.01', '100', true],
    ['0.30', '0.3', false],
  ])('%s con umbral %s → %s', (monto, umbral, a) => {
    expect(superaUmbral(monto, umbral)).toBe(a);
  });
});

describe('minimoDe (H7: absoluto de la cuenta o % del último depósito validado)', () => {
  it.each([
    {
      caso: 'sin depósitos y sin mínimo por obra: 0',
      minimo: null,
      ultimo: null,
      pct: 20,
      a: '0.00',
    },
    {
      caso: '20 % del último depósito',
      minimo: null,
      ultimo: '100000',
      pct: 20,
      a: '20000.00',
    },
    {
      caso: 'redondea al centavo, mitad hacia arriba',
      minimo: null,
      ultimo: '0.03',
      pct: 50,
      a: '0.02',
    },
    {
      caso: 'otro porcentaje',
      minimo: null,
      ultimo: '12345.67',
      pct: 30,
      a: '3703.70',
    },
    {
      caso: 'el mínimo por obra pisa al porcentaje',
      minimo: '5000',
      ultimo: '100000',
      pct: 20,
      a: '5000.00',
    },
    {
      caso: 'el mínimo por obra vale aunque no haya depósitos',
      minimo: '5000',
      ultimo: null,
      pct: 20,
      a: '5000.00',
    },
    {
      caso: 'un mínimo por obra de 0 apaga el aviso por porcentaje',
      minimo: '0',
      ultimo: '100000',
      pct: 20,
      a: '0.00',
    },
  ])('$caso', ({ minimo, ultimo, pct, a }) => {
    expect(minimoDe({ minimoReposicion: minimo }, ultimo, pct)).toBe(a);
  });
});

describe('cruzoMinimo (CA-5.2, H7: un aviso por cruce, de ≥ mínimo a < mínimo)', () => {
  it.each([
    {
      caso: 'baja de arriba a abajo: avisa',
      antes: '30000',
      despues: '15000',
      minimo: '20000',
      a: true,
    },
    {
      caso: 'baja justo desde el mínimo: avisa',
      antes: '20000',
      despues: '19999.99',
      minimo: '20000',
      a: true,
    },
    {
      caso: 'queda justo en el mínimo: no avisa',
      antes: '30000',
      despues: '20000',
      minimo: '20000',
      a: false,
    },
    {
      caso: 'ya estaba abajo: no repite',
      antes: '15000',
      despues: '10000',
      minimo: '20000',
      a: false,
    },
    {
      caso: 'sube: no avisa',
      antes: '15000',
      despues: '115000',
      minimo: '20000',
      a: false,
    },
    {
      caso: 'sin cambios: no avisa',
      antes: '30000',
      despues: '30000',
      minimo: '20000',
      a: false,
    },
    {
      caso: 'mínimo 0 y el saldo pasa a negativo: avisa',
      antes: '0',
      despues: '-100',
      minimo: '0',
      a: true,
    },
    {
      caso: 'decimal exacto en el borde',
      antes: '0.30',
      despues: '0.29',
      minimo: '0.3',
      a: true,
    },
  ])('$caso', ({ antes, despues, minimo, a }) => {
    expect(cruzoMinimo(antes, despues, minimo)).toBe(a);
  });
});
