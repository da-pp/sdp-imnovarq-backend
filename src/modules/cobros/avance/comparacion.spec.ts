// T013 (spec 004, RF-9): % ejecutado (avance certificado, simulado) contra
// % pagado, y la alerta cuando lo pagado lo supera más allá del umbral.
import { comparar } from './comparacion.js';

describe('Ejecutado contra pagado', () => {
  it('calcula el % pagado con 2 decimales exactos', () => {
    expect(
      comparar({
        total: '3000.00',
        pagado: '1000.00',
        ejecutadoPct: '30.00',
        umbralPct: 15,
      }),
    ).toEqual({
      pagadoPct: '33.33',
      ejecutadoPct: '30.00',
      diferenciaPct: '3.33',
      alerta: false,
    });
  });

  it('alerta si lo pagado supera lo ejecutado más que el umbral (CA-9.3)', () => {
    expect(
      comparar({
        total: '1000.00',
        pagado: '600.00',
        ejecutadoPct: '40.00',
        umbralPct: 15,
      }),
    ).toMatchObject({
      diferenciaPct: '20.00',
      alerta: true,
    });
  });

  it('justo en el umbral no alerta', () => {
    expect(
      comparar({
        total: '1000.00',
        pagado: '550.00',
        ejecutadoPct: '40.00',
        umbralPct: 15,
      }).alerta,
    ).toBe(false);
  });

  it('ejecutado por delante de lo pagado no alerta', () => {
    expect(
      comparar({
        total: '1000.00',
        pagado: '100.00',
        ejecutadoPct: '90.00',
        umbralPct: 15,
      }),
    ).toMatchObject({
      diferenciaPct: '-80.00',
      alerta: false,
    });
  });

  it('sin avance certificado (antes de la 007) no hay ejecutado ni alerta', () => {
    expect(
      comparar({
        total: '1000.00',
        pagado: '400.00',
        ejecutadoPct: null,
        umbralPct: 15,
      }),
    ).toEqual({
      pagadoPct: '40.00',
      ejecutadoPct: null,
      diferenciaPct: null,
      alerta: false,
    });
  });

  it('sin total no divide por cero', () => {
    expect(
      comparar({
        total: '0.00',
        pagado: '0.00',
        ejecutadoPct: null,
        umbralPct: 15,
      }).pagadoPct,
    ).toBe('0.00');
  });
});
