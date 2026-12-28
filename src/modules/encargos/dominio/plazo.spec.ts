import { describe, expect, it } from 'vitest';
import { fechaEstimada } from './plazo.js';

describe('fechaEstimada: plazo fijo o en días corridos desde la acreditación (014, regla 4, H3)', () => {
  it.each([
    [
      '2026-12-28',
      10,
      '2027-01-07',
      'regla 4: cruza el año, sin saltar feriados',
    ],
    ['2027-01-25', 10, '2027-02-04', 'cruza el mes'],
    ['2028-02-28', 1, '2028-02-29', '29 de febrero en año bisiesto'],
    ['2027-02-28', 1, '2027-03-01', 'año no bisiesto'],
    ['2027-03-06', 2, '2027-03-08', 'cuenta sábado y domingo'],
    ['2027-05-01', 45, '2027-06-15', 'un plazo largo'],
  ])(
    'relativo: %s + %i días corridos = %s (%s)',
    (acreditacion, dias, esperada) => {
      expect(
        fechaEstimada({ plazoDias: dias, plazoFecha: null }, acreditacion),
      ).toBe(esperada);
    },
  );

  it('fijo: devuelve la fecha pactada, sin importar la acreditación', () => {
    expect(
      fechaEstimada(
        { plazoDias: null, plazoFecha: '2027-03-15' },
        '2027-01-10',
      ),
    ).toBe('2027-03-15');
  });

  it('fijo ya pasado al activarse (T019, R6): null, la fecha queda a confirmar', () => {
    const plazo = { plazoDias: null, plazoFecha: '2027-01-05' };
    expect(fechaEstimada(plazo, '2026-12-20', '2027-01-06')).toBeNull();
    // El mismo día todavía vale; sin `hoy`, como antes.
    expect(fechaEstimada(plazo, '2026-12-20', '2027-01-05')).toBe('2027-01-05');
    expect(fechaEstimada(plazo, '2026-12-20')).toBe('2027-01-05');
    // El relativo no se toca aunque caiga antes de hoy.
    expect(
      fechaEstimada(
        { plazoDias: 5, plazoFecha: null },
        '2026-12-01',
        '2027-01-06',
      ),
    ).toBe('2026-12-06');
  });

  it('sin plazo: null (fecha de entrega a confirmar)', () => {
    expect(
      fechaEstimada({ plazoDias: null, plazoFecha: null }, '2027-01-10'),
    ).toBeNull();
  });

  it('los dos plazos a la vez es un error de programación (lo impide el CHECK)', () => {
    expect(() =>
      fechaEstimada({ plazoDias: 10, plazoFecha: '2027-03-15' }, '2027-01-10'),
    ).toThrow();
  });
});
