import { describe, expect, it } from 'vitest';
import { cuitValido, normalizarCuit } from './cuit.js';

describe('normalizarCuit (014, H14)', () => {
  it.each([
    ['20-12345678-6', '20123456786'],
    ['20123456786', '20123456786'],
    [' 33 69345023 9 ', '33693450239'],
    ['30.50001091.2', '30500010912'],
  ])('%s → %s', (entrada, salida) => {
    expect(normalizarCuit(entrada)).toBe(salida);
  });

  it.each(['', '2012345678', '201234567861', '20-1234567A-6', 'veinte'])(
    '%s: no es un CUIT de 11 dígitos (null)',
    (entrada) => {
      expect(normalizarCuit(entrada)).toBeNull();
    },
  );
});

describe('cuitValido: dígito verificador módulo 11 (014, H14)', () => {
  it.each([
    ['20123456786', 'persona humana'],
    ['33693450239', 'persona jurídica (AFIP)'],
    ['30500010912', 'persona jurídica'],
    ['20000000400', 'resto 0: el dígito es 0'],
  ])('%s es válido (%s)', (cuit) => {
    expect(cuitValido(cuit)).toBe(true);
  });

  it.each([
    ['20123456787', 'dígito equivocado'],
    ['33693450230', 'dígito equivocado'],
    ['20000000010', 'resto 10: ningún dígito es válido'],
    ['20000000011', 'resto 10: ningún dígito es válido'],
    ['20-12345678-6', 'sin normalizar'],
    ['2012345678', '10 dígitos'],
    ['', 'vacío'],
  ])('%s no es válido (%s)', (cuit) => {
    expect(cuitValido(cuit)).toBe(false);
  });
});
