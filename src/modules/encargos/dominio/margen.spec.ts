import { describe, expect, it } from 'vitest';
import {
  type PagoParaMargen,
  margenPresupuestado,
  margenReal,
  pagado,
} from './margen.js';

const pago = (
  moneda: 'ARS' | 'USD',
  monto: string,
  estado: 'REGISTRADO' | 'ANULADO' = 'REGISTRADO',
): PagoParaMargen => ({ moneda, monto, estado });

describe('margenPresupuestado: Σ (precio − costo) de las partidas aceptadas (014, H10)', () => {
  it.each([
    [
      'USD',
      [
        { precio: '1000.00', costo: '700.00' },
        { precio: '250.50', costo: '150.25' },
      ],
      {
        precio: '1250.50',
        costo: '850.25',
        monto: '400.25',
        porcentaje: '32.01',
      },
    ],
    [
      'ARS',
      [
        { precio: '0.10', costo: '0.05' },
        { precio: '0.20', costo: '0.05' },
      ],
      { precio: '0.30', costo: '0.10', monto: '0.20', porcentaje: '66.67' },
    ],
    [
      'ARS',
      [{ precio: '100', costo: '120' }],
      {
        precio: '100.00',
        costo: '120.00',
        monto: '-20.00',
        porcentaje: '-20.00',
      },
    ],
    [
      'ARS',
      [{ precio: '0', costo: '0' }],
      { precio: '0.00', costo: '0.00', monto: '0.00', porcentaje: null },
    ],
    [
      'USD',
      [],
      { precio: '0.00', costo: '0.00', monto: '0.00', porcentaje: null },
    ],
  ] as const)('%s %o → %o', (moneda, partidas, esperado) => {
    expect(margenPresupuestado(moneda, partidas)).toEqual({
      moneda,
      ...esperado,
    });
  });

  it('acepta Decimal de Prisma (cualquier cosa con toString)', () => {
    const d = (v: string) => ({ toString: () => v });
    expect(
      margenPresupuestado('ARS', [{ precio: d('10.5'), costo: d('3.25') }])
        .monto,
    ).toBe('7.25');
  });
});

describe('pagado al proveedor por moneda (014, CA-5.1)', () => {
  it('suma los vigentes por moneda, ordenados, sin los anulados', () => {
    expect(
      pagado([
        pago('USD', '100.10'),
        pago('ARS', '5000'),
        pago('USD', '0.20'),
        pago('USD', '999', 'ANULADO'),
      ]),
    ).toEqual([
      { moneda: 'ARS', monto: '5000.00' },
      { moneda: 'USD', monto: '100.30' },
    ]);
  });

  it('una moneda con solo pagos anulados no aparece', () => {
    expect(pagado([pago('ARS', '10', 'ANULADO')])).toEqual([]);
  });
});

describe('margenReal: cobrado − pagado vigente, por moneda (014, CA-5.2, H10)', () => {
  it.each([
    [
      'misma moneda',
      [{ moneda: 'USD', monto: '700.00' }],
      [pago('USD', '500.00')],
      [
        {
          moneda: 'USD',
          cobrado: '700.00',
          pagado: '500.00',
          margen: '200.00',
        },
      ],
    ],
    [
      'cobro en USD y pago en ARS: dos filas, sin conversión',
      [{ moneda: 'USD', monto: '700' }],
      [pago('ARS', '350000')],
      [
        {
          moneda: 'ARS',
          cobrado: '0.00',
          pagado: '350000.00',
          margen: '-350000.00',
        },
        { moneda: 'USD', cobrado: '700.00', pagado: '0.00', margen: '700.00' },
      ],
    ],
    [
      'los anulados no restan',
      [{ moneda: 'ARS', monto: '1000' }],
      [pago('ARS', '400'), pago('ARS', '600', 'ANULADO')],
      [
        {
          moneda: 'ARS',
          cobrado: '1000.00',
          pagado: '400.00',
          margen: '600.00',
        },
      ],
    ],
    [
      'decimal exacto (0.10 + 0.20)',
      [
        { moneda: 'USD', monto: '0.10' },
        { moneda: 'USD', monto: '0.20' },
      ],
      [pago('USD', '0.05'), pago('USD', '0.05')],
      [{ moneda: 'USD', cobrado: '0.30', pagado: '0.10', margen: '0.20' }],
    ],
    ['sin cobros ni pagos', [], [], []],
    ['solo un pago anulado: sin filas', [], [pago('USD', '10', 'ANULADO')], []],
  ] as const)('%s', (_caso, cobrado, pagos, esperado) => {
    expect(margenReal(cobrado, pagos)).toEqual(esperado);
  });
});
