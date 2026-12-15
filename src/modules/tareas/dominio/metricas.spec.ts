// Spec 007, T008: métricas del contratista y horas perdidas por bloqueo.
import type { Calendario } from '../../cronograma/motor/calendario.js';
import {
  diasAtraso,
  horasPerdidas,
  pctCorrecciones,
  promedioCalificacion,
} from './metricas.js';

const cal: Calendario = {
  feriados: new Set(['2027-01-06']),
  permitidas: null,
  ruido: null,
};

describe('Métricas del contratista (CA-2.1, CA-7.2)', () => {
  it('calificación promedio con un decimal', () => {
    expect(promedioCalificacion([])).toBeNull();
    expect(
      promedioCalificacion([
        { calidad: 5, puntualidad: 4, limpieza: 5 },
        { calidad: 3, puntualidad: 3, limpieza: 4 },
      ]),
    ).toBe('4.0');
    expect(
      promedioCalificacion([{ calidad: 5, puntualidad: 5, limpieza: 4 }]),
    ).toBe('4.7');
  });

  it('% de correcciones sobre tareas entregadas', () => {
    expect(pctCorrecciones(0, 0)).toBeNull();
    expect(pctCorrecciones(3, 1)).toBe('33.33');
    expect(pctCorrecciones(4, 4)).toBe('100.00');
  });
});

describe('Días de atraso en días de obra (CA-7.2)', () => {
  it('a tiempo o antes → 0', () => {
    expect(diasAtraso('2027-01-05', '2027-01-05', cal)).toBe(0);
    expect(diasAtraso('2027-01-05', '2027-01-04', cal)).toBe(0);
    expect(diasAtraso(null, '2027-01-04', cal)).toBe(0);
  });

  it('saltea domingos y feriados (el sábado es día de obra)', () => {
    // fin martes 05/01; miércoles 06 feriado; aprobada el lunes 11:
    // jue 07, vie 08, sáb 09 y lun 11 = 4.
    expect(diasAtraso('2027-01-05', '2027-01-11', cal)).toBe(4);
  });
});

describe('Horas perdidas por bloqueo (CA-8.4)', () => {
  const ocup = [
    { fecha: '2027-01-04', horas: '8.00' },
    { fecha: '2027-01-05', horas: '8.00' },
    { fecha: '2027-01-09', horas: '5.00' },
  ];

  it('suma las horas planificadas de los días del tramo', () => {
    expect(horasPerdidas(ocup, null, '2027-01-05')).toBe('16.00');
    expect(horasPerdidas(ocup, '2027-01-04', '2027-01-09')).toBe('13.00');
  });

  it('idempotente: lo ya computado no vuelve a sumar', () => {
    expect(horasPerdidas(ocup, '2027-01-09', '2027-01-09')).toBe('0.00');
  });
});
