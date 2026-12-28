import { describe, expect, it } from 'vitest';
import { margen, totalLinea, totales } from './margen.js';

describe('margen de un producto (013, CA-3.2)', () => {
  it.each([
    ['1000.00', '600.00', '400.00', '40.00'],
    ['1000', '0', '1000.00', '100.00'],
    ['300.00', '200.00', '100.00', '33.33'],
    ['300.00', '100.00', '200.00', '66.67'],
    ['0.30', '0.10', '0.20', '66.67'],
    ['100.00', '100.00', '0.00', '0.00'],
    // Costo mayor que el precio: margen negativo, sin redondear a cero.
    ['100.00', '150.00', '-50.00', '-50.00'],
  ])('precio %s y costo %s → %s (%s %)', (precio, costo, monto, porcentaje) => {
    expect(margen(precio, costo)).toEqual({ monto, porcentaje });
  });

  it('con precio 0 el porcentaje es null (no se divide por cero)', () => {
    expect(margen('0', '10.00')).toEqual({ monto: '-10.00', porcentaje: null });
    expect(margen('0.00', '0')).toEqual({ monto: '0.00', porcentaje: null });
  });

  it('acepta los Decimal de Prisma (cualquier cosa con toString)', () => {
    const d = (v: string) => ({ toString: () => v });
    expect(margen(d('250.50'), d('100.25'))).toEqual({
      monto: '150.25',
      porcentaje: '59.98',
    });
  });

  it('es exacto: 0.10 + 0.20 no da 0.30000000000000004', () => {
    expect(margen('0.30', '0.10').monto).toBe('0.20');
    expect(
      totales([
        { cantidad: '1', precioUnitario: '0.10', costoUnitario: '0.05' },
        { cantidad: '1', precioUnitario: '0.20', costoUnitario: '0.05' },
      ]).total,
    ).toBe('0.30');
  });
});

describe('total de una línea (013, CA-4.2): cantidad × precio al centavo', () => {
  it.each([
    ['1', '1000.00', '1000.00'],
    ['2', '1250.50', '2501.00'],
    ['1.5', '100.00', '150.00'],
    ['0.33', '10.00', '3.30'],
    // Redondeo mitad hacia arriba, como los subtotales de la 003.
    ['0.5', '0.01', '0.01'],
    ['2.25', '0.33', '0.74'],
    ['3', '0.10', '0.30'],
  ])('%s × %s = %s', (cantidad, precio, total) => {
    expect(totalLinea(cantidad, precio)).toBe(total);
  });
});

describe('totales de una venta (013, CA-4.3)', () => {
  it('suma total y costo por línea y calcula el margen', () => {
    expect(
      totales([
        { cantidad: '2', precioUnitario: '1500.00', costoUnitario: '900.00' },
        { cantidad: '1.5', precioUnitario: '100.00', costoUnitario: '80.10' },
      ]),
    ).toEqual({ total: '3150.00', costo: '1920.15', margen: '1229.85' });
  });

  it('el costo de cada línea también se redondea al centavo', () => {
    expect(
      totales([
        { cantidad: '0.5', precioUnitario: '0.03', costoUnitario: '0.01' },
      ]),
    ).toEqual({ total: '0.02', costo: '0.01', margen: '0.01' });
  });

  it('sin líneas, todo en cero', () => {
    expect(totales([])).toEqual({
      total: '0.00',
      costo: '0.00',
      margen: '0.00',
    });
  });
});
