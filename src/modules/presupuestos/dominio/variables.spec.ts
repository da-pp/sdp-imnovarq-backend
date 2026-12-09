// T048 (spec 003, H14): motor de variables de las cláusulas (RF-4).
import {
  desconocidas,
  disparadorEnTexto,
  planEnTexto,
  resolver,
  variablesDe,
} from './variables.js';

describe('Variables de las cláusulas (RF-4)', () => {
  it('lista las variables del texto sin repetir, en orden de aparición', () => {
    expect(
      variablesDe('Vigencia {N} días. Plan: {plan}. Otra vez {N}.'),
    ).toEqual(['N', 'plan']);
    expect(variablesDe('Sin variables { ni } llaves vacías {}')).toEqual([]);
  });

  it('detecta las variables que no existen', () => {
    expect(desconocidas('{N} {dias_entrega} {meses_garantia} {plan}')).toEqual(
      [],
    );
    expect(desconocidas('{N} {descuento} {Plan}')).toEqual([
      'descuento',
      'Plan',
    ]);
  });

  it('reemplaza las que tienen valor y deja a la vista las que faltan', () => {
    const r = resolver(
      'Entrega en {dias_entrega} días, garantía de {meses_garantia} meses, vigencia {N}.',
      { dias_entrega: 30, meses_garantia: null, N: '' },
    );
    expect(r.texto).toBe(
      'Entrega en 30 días, garantía de {meses_garantia} meses, vigencia {N}.',
    );
    expect(r.faltan).toEqual(['meses_garantia', 'N']);
  });

  it('una variable que falta dos veces se informa una sola vez', () => {
    expect(resolver('{N} y {N}', {}).faltan).toEqual(['N']);
  });

  it('describe el plan en palabras, sin ceros de más', () => {
    expect(
      planEnTexto(
        [
          {
            monto: '700.00',
            porcentaje: '70.0000',
            disparador: 'Al aceptar (seña)',
          },
          {
            monto: '300.00',
            porcentaje: '33.3300',
            disparador: 'Contra entrega',
          },
        ],
        'ARS',
      ),
    ).toBe('70 % al aceptar (seña), 33.33 % contra entrega');
  });

  it('sin porcentaje usa el monto con el signo de la moneda', () => {
    expect(
      planEnTexto(
        [{ monto: '1500.00', porcentaje: null, disparador: 'El 01/03/2027' }],
        'USD',
      ),
    ).toBe('US$ 1500.00 el 01/03/2027');
    expect(
      planEnTexto(
        [{ monto: '10.00', porcentaje: null, disparador: 'X' }],
        'ARS',
      ),
    ).toBe('$ 10.00 x');
  });

  it('pone en palabras cada disparador de cuota', () => {
    expect(disparadorEnTexto('AL_ACEPTAR', null)).toBe('Al aceptar (seña)');
    expect(disparadorEnTexto('FECHA', { fecha: '2027-03-01' })).toBe(
      'El 01/03/2027',
    );
    expect(disparadorEnTexto('HITO_CRONOGRAMA', { hito: 'Fin de obra' })).toBe(
      'Fin de obra',
    );
    expect(disparadorEnTexto('HITO_EVENTO', { hito: 'Contra entrega' })).toBe(
      'Contra entrega',
    );
    expect(disparadorEnTexto('RELATIVO', { dias: 15, desde: 'La seña' })).toBe(
      'A los 15 días de la seña',
    );
    expect(disparadorEnTexto('RELATIVO', { dias: 15 })).toBe('A los 15 días');
    expect(disparadorEnTexto('OTRO', null)).toBe('OTRO');
  });
});
