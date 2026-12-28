import { describe, expect, it } from 'vitest';
import {
  aMarcar,
  avisoQueCorresponde,
  type MarcasAviso,
} from './vencimientos.js';

const SIN: MarcasAviso = { d30: false, d15: false, dia: false, vencido: false };
const VENCE = '2027-03-31';

describe('aviso de vencimiento que corresponde (CA-3.1, H16)', () => {
  it.each([
    ['2027-02-27', null], // faltan 32 días
    ['2027-03-01', 'D30'], // faltan 30
    ['2027-03-10', 'D30'], // faltan 21: D30 perdido, se manda igual
    ['2027-03-16', 'D15'], // faltan 15
    ['2027-03-30', 'D15'], // faltan 1: solo el más cercano
    ['2027-03-31', 'DIA'],
    ['2027-04-01', 'VENCIDO'],
    ['2027-06-01', 'VENCIDO'],
  ] as const)('hoy %s sin marcas → %s', (hoy, esperado) => {
    expect(avisoQueCorresponde(VENCE, hoy, SIN)).toBe(esperado);
  });

  it.each([
    ['2027-03-01', { ...SIN, d30: true }, null],
    ['2027-03-16', { ...SIN, d30: true }, 'D15'],
    ['2027-03-16', { ...SIN, d30: true, d15: true }, null],
    ['2027-03-31', { ...SIN, d30: true, d15: true }, 'DIA'],
    ['2027-03-31', { ...SIN, d30: true, d15: true, dia: true }, null],
    [
      '2027-04-01',
      { d30: true, d15: true, dia: true, vencido: false },
      'VENCIDO',
    ],
    ['2027-04-02', { d30: true, d15: true, dia: true, vencido: true }, null],
  ] as const)(
    'hoy %s con marcas %o → %s (idempotente)',
    (hoy, marcas, esperado) => {
      expect(avisoQueCorresponde(VENCE, hoy, marcas)).toBe(esperado);
    },
  );

  it('un aviso posterior ya marcado anula los anteriores', () => {
    expect(
      avisoQueCorresponde(VENCE, '2027-03-10', { ...SIN, d15: true }),
    ).toBeNull();
  });

  it('documento renovado (sin marcas, vencimiento lejano): nada', () => {
    expect(avisoQueCorresponde('2028-03-31', '2027-03-31', SIN)).toBeNull();
  });

  it('días configurables', () => {
    expect(avisoQueCorresponde(VENCE, '2027-02-14', SIN, [45, 10])).toBe('D30');
    expect(avisoQueCorresponde(VENCE, '2027-03-21', SIN, [45, 10])).toBe('D15');
    expect(avisoQueCorresponde(VENCE, '2027-03-22', SIN, [10])).toBe('D30');
  });
});

describe('marcas que deja un aviso (días perdidos)', () => {
  it.each([
    ['D30', ['D30']],
    ['D15', ['D30', 'D15']],
    ['DIA', ['D30', 'D15', 'DIA']],
    ['VENCIDO', ['D30', 'D15', 'DIA', 'VENCIDO']],
  ] as const)('%s marca %o', (aviso, esperado) => {
    expect(aMarcar(aviso)).toEqual(esperado);
  });
});
