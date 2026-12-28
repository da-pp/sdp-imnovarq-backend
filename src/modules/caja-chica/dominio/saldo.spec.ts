import { describe, expect, it } from 'vitest';
import { resumen, saldoTras, superaSaldo } from './saldo.js';

const gasto = (
  monto: string,
  estado: Parameters<typeof resumen>[0]['gastos'][number]['estado'],
) => ({ monto, estado });

describe('saldo del fondo (regla 4: asignado + reintegrado − gastos)', () => {
  it.each([
    {
      caso: 'sin movimientos',
      e: { inicial: '50000', ampliaciones: [], reintegros: [], gastos: [] },
      asignado: '50000.00',
      gastado: '0.00',
      saldo: '50000.00',
      porReintegrar: '0.00',
    },
    {
      caso: 'con ampliaciones',
      e: {
        inicial: '50000',
        ampliaciones: ['10000.50', '2000'],
        reintegros: [],
        gastos: [],
      },
      asignado: '62000.50',
      gastado: '0.00',
      saldo: '62000.50',
      porReintegrar: '0.00',
    },
    {
      caso: 'los gastos en cualquier estado descuentan; el rechazado también (CA-3.2)',
      e: {
        inicial: '10000',
        ampliaciones: [],
        reintegros: [],
        gastos: [
          gasto('1000', 'CARGADO'),
          gasto('2000', 'APROBADO'),
          gasto('500', 'RECHAZADO'),
        ],
      },
      asignado: '10000.00',
      gastado: '3500.00',
      saldo: '6500.00',
      porReintegrar: '2000.00',
    },
    {
      caso: 'el reintegro repone lo gastado (regla 3)',
      e: {
        inicial: '10000',
        ampliaciones: [],
        reintegros: ['3000'],
        gastos: [gasto('3000', 'REINTEGRADO'), gasto('1200.25', 'APROBADO')],
      },
      asignado: '10000.00',
      gastado: '4200.25',
      saldo: '8799.75',
      porReintegrar: '1200.25',
    },
    {
      caso: 'saldo negativo: el responsable puso plata propia (CA-2.3)',
      e: {
        inicial: '1000',
        ampliaciones: [],
        reintegros: [],
        gastos: [gasto('1500.10', 'CARGADO')],
      },
      asignado: '1000.00',
      gastado: '1500.10',
      saldo: '-500.10',
      porReintegrar: '0.00',
    },
    {
      caso: 'decimal exacto: 0.10 + 0.20 es 0.30, sin float',
      e: {
        inicial: '0.30',
        ampliaciones: [],
        reintegros: [],
        gastos: [gasto('0.10', 'CARGADO'), gasto('0.20', 'CARGADO')],
      },
      asignado: '0.30',
      gastado: '0.30',
      saldo: '0.00',
      porReintegrar: '0.00',
    },
  ])('$caso', ({ e, asignado, gastado, saldo, porReintegrar }) => {
    const r = resumen(e);
    expect(r.asignado).toBe(asignado);
    expect(r.gastado.total).toBe(gastado);
    expect(r.saldo).toBe(saldo);
    expect(r.porReintegrar).toBe(porReintegrar);
  });

  it('separa inicial, ampliado, gastado por estado y reintegrado', () => {
    const r = resumen({
      inicial: { toString: () => '100.00' },
      ampliaciones: ['50'],
      reintegros: ['30', '20'],
      gastos: [
        gasto('10', 'CARGADO'),
        gasto('20', 'APROBADO'),
        gasto('30', 'RECHAZADO'),
        gasto('50', 'REINTEGRADO'),
      ],
    });
    expect(r).toEqual({
      inicial: '100.00',
      ampliado: '50.00',
      asignado: '150.00',
      gastado: {
        CARGADO: '10.00',
        APROBADO: '20.00',
        RECHAZADO: '30.00',
        REINTEGRADO: '50.00',
        total: '110.00',
      },
      reintegrado: '50.00',
      porReintegrar: '20.00',
      saldo: '90.00',
    });
  });

  it.each([
    ['1000.00', '200', '800.00', false],
    ['1000.00', '1000', '0.00', false],
    ['1000.00', '1000.01', '-0.01', true],
    ['-50.00', '10', '-60.00', true],
  ])(
    'saldo %s menos %s queda en %s (supera: %s)',
    (saldo, monto, tras, supera) => {
      expect(saldoTras(saldo, monto)).toBe(tras);
      expect(superaSaldo(tras)).toBe(supera);
    },
  );
});
