// T007 (spec 006): días de obra entre fechas, para desvíos (CA-6.4) y el
// corrimiento por suspensión (CA-7.2).
import type { Calendario } from './calendario.js';
import { diasHabilesEntre, sumarDiasHabiles } from './dias-habiles.js';

const cal: Calendario = {
  feriados: new Set(['2026-12-25']),
  permitidas: null,
  ruido: null,
};

describe('Días de obra', () => {
  it('cuenta los días de obra de [desde, hasta): sábados sí, domingos y feriados no', () => {
    // lun 14 a lun 21: lun-sáb = 6 días.
    expect(diasHabilesEntre('2026-12-14', '2026-12-21', cal)).toBe(6);
    // lun 21 a lun 28: el 25 es feriado.
    expect(diasHabilesEntre('2026-12-21', '2026-12-28', cal)).toBe(5);
  });

  it('es negativo si la segunda fecha es anterior, y cero si son iguales', () => {
    expect(diasHabilesEntre('2026-12-21', '2026-12-14', cal)).toBe(-6);
    expect(diasHabilesEntre('2026-12-14', '2026-12-14', cal)).toBe(0);
  });

  it('los sábados excluidos por la ficha no cuentan', () => {
    const sinSabado: Calendario = {
      ...cal,
      permitidas: [
        {
          dias: ['LUN', 'MAR', 'MIE', 'JUE', 'VIE'],
          desde: '08:00',
          hasta: '18:00',
        },
      ],
    };
    expect(diasHabilesEntre('2026-12-14', '2026-12-21', sinSabado)).toBe(5);
  });

  it('suma días de obra salteando domingos y feriados', () => {
    expect(sumarDiasHabiles('2026-12-14', 0, cal)).toBe('2026-12-14');
    expect(sumarDiasHabiles('2026-12-18', 2, cal)).toBe('2026-12-21');
    expect(sumarDiasHabiles('2026-12-24', 1, cal)).toBe('2026-12-26');
  });

  it('sumar y contar son inversos', () => {
    const fin = sumarDiasHabiles('2026-12-14', 10, cal);
    expect(diasHabilesEntre('2026-12-14', fin, cal)).toBe(10);
  });
});
