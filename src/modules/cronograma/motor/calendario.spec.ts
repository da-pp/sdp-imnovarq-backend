// T005 (spec 006): turnos disponibles por día, para la obra y para una tarea.
// CA-1.3, CA-1.6, CA-1.7, CA-2.1 a CA-2.4.
import {
  type Calendario,
  diaSemana,
  HORAS_TURNO,
  sumarDias,
  turnosDeTarea,
  turnosDelDia,
} from './calendario.js';

// Semana de referencia: lunes 14/12/2026 a domingo 20/12/2026.
const LUN = '2026-12-14';
const MAR = '2026-12-15';
const SAB = '2026-12-19';
const DOM = '2026-12-20';

const libre: Calendario = {
  feriados: new Set(),
  permitidas: null,
  ruido: null,
};

describe('Fechas como días calendario', () => {
  it('sabe el día de la semana sin depender de la zona horaria', () => {
    expect(diaSemana(LUN)).toBe('LUN');
    expect(diaSemana(SAB)).toBe('SAB');
    expect(diaSemana(DOM)).toBe('DOM');
  });

  it('suma días cruzando meses y años', () => {
    expect(sumarDias('2026-12-31', 1)).toBe('2027-01-01');
    expect(sumarDias('2027-03-01', -1)).toBe('2027-02-28');
  });
});

describe('Turnos de la obra (CA-2.1, CA-2.2, CA-2.4)', () => {
  it('de lunes a viernes, mañana 08-12 y tarde 14-18, de 4 h', () => {
    expect(turnosDelDia(LUN, libre)).toEqual(['M', 'T']);
    expect(HORAS_TURNO.M).toBe(4);
    expect(HORAS_TURNO.T).toBe(4);
  });

  it('el sábado, un único turno de 08 a 13, de 5 h', () => {
    expect(turnosDelDia(SAB, libre)).toEqual(['S']);
    expect(HORAS_TURNO.S).toBe(5);
  });

  it('se saltean domingos y feriados', () => {
    expect(turnosDelDia(DOM, libre)).toEqual([]);
    expect(turnosDelDia(MAR, { ...libre, feriados: new Set([MAR]) })).toEqual(
      [],
    );
  });

  it('se saltean los días bloqueados (tramo de una suspensión)', () => {
    const cal = { ...libre, bloqueos: [{ desde: LUN, hasta: MAR }] };
    expect(turnosDelDia(LUN, cal)).toEqual([]);
    expect(turnosDelDia(MAR, cal)).toEqual([]);
    expect(turnosDelDia('2026-12-16', cal)).toEqual(['M', 'T']);
  });
});

describe('Horarios permitidos de la ficha (CA-2.3, CA-2.4)', () => {
  it('un turno queda solo si la franja lo contiene entero', () => {
    const cal: Calendario = {
      ...libre,
      permitidas: [
        { dias: ['LUN'], desde: '09:00', hasta: '18:00' },
        { dias: ['MAR'], desde: '08:00', hasta: '18:00' },
      ],
    };
    // Lunes: la mañana empieza 08:00, fuera de la franja.
    expect(turnosDelDia(LUN, cal)).toEqual(['T']);
    expect(turnosDelDia(MAR, cal)).toEqual(['M', 'T']);
    // Un día sin franja no tiene turnos.
    expect(turnosDelDia('2026-12-16', cal)).toEqual([]);
  });

  it('el reglamento puede excluir el sábado', () => {
    const cal: Calendario = {
      ...libre,
      permitidas: [
        {
          dias: ['LUN', 'MAR', 'MIE', 'JUE', 'VIE'],
          desde: '08:00',
          hasta: '18:00',
        },
      ],
    };
    expect(turnosDelDia(SAB, cal)).toEqual([]);
  });
});

describe('Turnos de una tarea según su modalidad (CA-1.3, CA-1.5, CA-1.6)', () => {
  it('turno mañana usa la mañana; el sábado, el turno de 5 h', () => {
    expect(turnosDeTarea(LUN, libre, 'TURNO_MANANA', false)).toEqual(['M']);
    expect(turnosDeTarea(SAB, libre, 'TURNO_MANANA', false)).toEqual(['S']);
  });

  it('turno tarde usa la tarde y no trabaja el sábado', () => {
    expect(turnosDeTarea(LUN, libre, 'TURNO_TARDE', false)).toEqual(['T']);
    expect(turnosDeTarea(SAB, libre, 'TURNO_TARDE', false)).toEqual([]);
  });

  it('día completo usa mañana y tarde; el sábado, el turno de 5 h', () => {
    expect(turnosDeTarea(LUN, libre, 'DIA_COMPLETO', false)).toEqual([
      'M',
      'T',
    ]);
    expect(turnosDeTarea(SAB, libre, 'DIA_COMPLETO', false)).toEqual(['S']);
  });

  it('día completo con un solo turno permitido trabaja ese turno', () => {
    const cal: Calendario = {
      ...libre,
      permitidas: [{ dias: ['LUN'], desde: '13:00', hasta: '19:00' }],
    };
    expect(turnosDeTarea(LUN, cal, 'DIA_COMPLETO', false)).toEqual(['T']);
  });
});

describe('Tareas ruidosas (CA-1.7, CA-2.3)', () => {
  it('si no se permite ruido a la mañana, una demolición va a la tarde', () => {
    const cal: Calendario = {
      ...libre,
      ruido: [
        {
          dias: ['LUN', 'MAR', 'MIE', 'JUE', 'VIE'],
          desde: '14:00',
          hasta: '18:00',
        },
      ],
    };
    expect(turnosDeTarea(LUN, cal, 'DIA_COMPLETO', true)).toEqual(['T']);
    expect(turnosDeTarea(LUN, cal, 'TURNO_MANANA', true)).toEqual([]);
    // Una tarea no ruidosa no se ve afectada.
    expect(turnosDeTarea(LUN, cal, 'DIA_COMPLETO', false)).toEqual(['M', 'T']);
    // Sin franja de ruido el sábado, la ruidosa no trabaja ese día.
    expect(turnosDeTarea(SAB, cal, 'TURNO_MANANA', true)).toEqual([]);
  });

  it('sin franjas de ruido cargadas no hay restricción; lista vacía, nunca', () => {
    expect(turnosDeTarea(LUN, libre, 'DIA_COMPLETO', true)).toEqual(['M', 'T']);
    expect(
      turnosDeTarea(LUN, { ...libre, ruido: [] }, 'DIA_COMPLETO', true),
    ).toEqual([]);
  });

  it('el ruido no habilita turnos que los horarios permitidos excluyen', () => {
    const cal: Calendario = {
      ...libre,
      permitidas: [{ dias: ['LUN'], desde: '08:00', hasta: '12:00' }],
      ruido: [{ dias: ['LUN'], desde: '08:00', hasta: '18:00' }],
    };
    expect(turnosDeTarea(LUN, cal, 'DIA_COMPLETO', true)).toEqual(['M']);
  });
});
