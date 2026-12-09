// T006 (spec 006): programación por turnos, dependencias, materiales,
// restricciones y conflictos de contratista. RF-1, RF-3, RF-4, RF-5.
import type { Calendario } from './calendario.js';
import {
  ErrorMotor,
  type Entrada,
  programar,
  type TareaEntrada,
} from './programar.js';

const libre: Calendario = {
  feriados: new Set(),
  permitidas: null,
  ruido: null,
};
const LUN = '2026-12-14';

const tarea = (
  id: string,
  horas: number | null,
  extra: Partial<TareaEntrada> = {},
): TareaEntrada => ({
  id,
  horas,
  modalidad: 'DIA_COMPLETO',
  ruidosa: false,
  ...extra,
});

const correr = (e: Partial<Entrada> & Pick<Entrada, 'tareas'>) =>
  programar({ ancla: LUN, calendario: libre, dependencias: [], ...e });

const de = (r: ReturnType<typeof programar>, id: string) => {
  const t = r.tareas.find((x) => x.id === id);
  if (!t) throw new Error(id);
  return t;
};

describe('Duración en turnos (CA-1.3, CA-1.6)', () => {
  it('32 h en día completo de lunes a jueves: 4 días', () => {
    const r = correr({ tareas: [tarea('a', 32)] });
    expect(de(r, 'a')).toMatchObject({ inicio: LUN, fin: '2026-12-17' });
    expect(de(r, 'a').turnos).toHaveLength(8);
    expect(r.fin).toBe('2026-12-17');
  });

  it('32 h en turno mañana: 8 días de obra, con el sábado de 5 h', () => {
    const r = correr({
      tareas: [tarea('a', 32, { modalidad: 'TURNO_MANANA' })],
    });
    // lun-vie 20 h + sáb 5 h = 25 h; faltan 7 h: lunes 4 h y martes 3 h.
    expect(de(r, 'a')).toMatchObject({ inicio: LUN, fin: '2026-12-22' });
    const ult = de(r, 'a').turnos.at(-1);
    expect(ult).toEqual({ fecha: '2026-12-22', turno: 'M', horas: 3 });
    expect(de(r, 'a').turnos.find((t) => t.turno === 'S')?.horas).toBe(5);
  });

  it('día completo que cruza el sábado usa sus 5 h', () => {
    const r = correr({ ancla: '2026-12-17', tareas: [tarea('a', 24)] });
    // jue 8 + vie 8 + sáb 5 = 21; lunes 3 h.
    expect(de(r, 'a').fin).toBe('2026-12-21');
  });

  it('turno tarde saltea el sábado', () => {
    const r = correr({
      ancla: '2026-12-18',
      tareas: [tarea('a', 8, { modalidad: 'TURNO_TARDE' })],
    });
    expect(de(r, 'a').turnos.map((t) => t.fecha)).toEqual([
      '2026-12-18',
      '2026-12-21',
    ]);
  });

  it('acepta duraciones con decimales sin errores de redondeo', () => {
    const r = correr({
      tareas: [tarea('a', 4.1, { modalidad: 'TURNO_MANANA' })],
    });
    expect(de(r, 'a').turnos.map((t) => t.horas)).toEqual([4, 0.1]);
  });

  it('una tarea sin duración queda sin fechas, y sus sucesoras también', () => {
    const r = correr({
      tareas: [tarea('a', null), tarea('b', 8), tarea('c', 8)],
      dependencias: [{ predecesoraId: 'a', sucesoraId: 'b' }],
    });
    expect(de(r, 'a')).toMatchObject({ inicio: null, fin: null, turnos: [] });
    expect(de(r, 'b')).toMatchObject({ inicio: null, fin: null });
    expect(de(r, 'c').inicio).toBe(LUN);
  });

  it('saltea feriados', () => {
    const r = correr({
      calendario: { ...libre, feriados: new Set([LUN]) },
      tareas: [tarea('a', 8)],
    });
    expect(de(r, 'a').inicio).toBe('2026-12-15');
  });
});

describe('Dependencias fin a inicio con arrastre (RF-3)', () => {
  it('la sucesora empieza en el turno siguiente al último de la predecesora', () => {
    const r = correr({
      tareas: [
        tarea('a', 4, { modalidad: 'TURNO_MANANA' }),
        tarea('b', 4, { modalidad: 'TURNO_TARDE' }),
      ],
      dependencias: [{ predecesoraId: 'a', sucesoraId: 'b' }],
    });
    // a: lunes a la mañana; b puede ir la tarde del mismo lunes.
    expect(de(r, 'b').turnos[0]).toEqual({ fecha: LUN, turno: 'T', horas: 4 });
    expect(de(r, 'b').desplazadaPor).toBe('DEPENDENCIA');
  });

  it('si la predecesora termina a la tarde, la sucesora de mañana va al día siguiente', () => {
    const r = correr({
      tareas: [tarea('a', 8), tarea('b', 4, { modalidad: 'TURNO_MANANA' })],
      dependencias: [{ predecesoraId: 'a', sucesoraId: 'b' }],
    });
    expect(de(r, 'b').inicio).toBe('2026-12-15');
  });

  it('mover una tarea arrastra a toda la cadena (CA-3.2)', () => {
    const base = {
      tareas: [tarea('a', 8), tarea('b', 8), tarea('c', 8)],
      dependencias: [
        { predecesoraId: 'a', sucesoraId: 'b' },
        { predecesoraId: 'b', sucesoraId: 'c' },
      ],
    };
    const antes = correr(base);
    expect(de(antes, 'c').inicio).toBe('2026-12-16');
    const despues = correr({
      ...base,
      tareas: [
        tarea('a', 8, { noAntesDe: '2026-12-21' }),
        tarea('b', 8),
        tarea('c', 8),
      ],
    });
    expect(de(despues, 'a')).toMatchObject({
      inicio: '2026-12-21',
      desplazadaPor: 'RESTRICCION',
    });
    expect(de(despues, 'c').inicio).toBe('2026-12-23');
  });

  it('rechaza dependencias circulares e informa el ciclo (CA-3.3)', () => {
    const e = (() => {
      try {
        correr({
          tareas: [tarea('a', 8), tarea('b', 8), tarea('c', 8)],
          dependencias: [
            { predecesoraId: 'a', sucesoraId: 'b' },
            { predecesoraId: 'b', sucesoraId: 'c' },
            { predecesoraId: 'c', sucesoraId: 'a' },
          ],
        });
      } catch (x) {
        return x;
      }
    })();
    expect(e).toBeInstanceOf(ErrorMotor);
    expect((e as ErrorMotor).codigo).toBe('DEPENDENCIA_CIRCULAR');
    expect([...(e as ErrorMotor).tareas].sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('Materiales (CA-4.1)', () => {
  it('ninguna tarea inicia antes de su entrega; puede ser el mismo día', () => {
    const r = correr({ tareas: [tarea('a', 8, { entrega: '2026-12-16' })] });
    expect(de(r, 'a')).toMatchObject({
      inicio: '2026-12-16',
      desplazadaPor: 'MATERIALES',
    });
  });
});

describe('Sin turnos posibles', () => {
  it('una tarea ruidosa sin franjas de ruido no entra nunca', () => {
    expect(() =>
      correr({
        calendario: { ...libre, ruido: [] },
        tareas: [tarea('a', 8, { ruidosa: true })],
        horizonteDias: 30,
      }),
    ).toThrow(
      expect.objectContaining({ codigo: 'TAREA_SIN_TURNOS', tareas: ['a'] }),
    );
  });
});

describe('Contratista en varias obras (RF-5)', () => {
  const ajena = (turno: 'M' | 'T' | 'S', diaCompleto = false, fecha = LUN) => ({
    obraId: 'otra',
    tareaId: 'x',
    contratistaId: 'c1',
    fecha,
    turno,
    diaCompleto,
  });

  it('dos obras el mismo día, una por turno, no es conflicto (CA-5.1)', () => {
    const r = correr({
      tareas: [
        tarea('a', 4, { modalidad: 'TURNO_TARDE', contratistaId: 'c1' }),
      ],
      ocupacionAjena: [ajena('M')],
    });
    expect(r.conflictos).toEqual([]);
  });

  it('el mismo turno en otra obra es conflicto, con obra, tarea, fecha y turno (CA-5.3)', () => {
    const r = correr({
      tareas: [
        tarea('a', 4, { modalidad: 'TURNO_MANANA', contratistaId: 'c1' }),
      ],
      ocupacionAjena: [ajena('M')],
    });
    expect(r.conflictos).toEqual([
      {
        tareaId: 'a',
        contratistaId: 'c1',
        fecha: LUN,
        turno: 'M',
        obraId: 'otra',
        tareaAjenaId: 'x',
      },
    ]);
  });

  it('día completo, propio o ajeno, no deja otra obra ese día (CA-5.2)', () => {
    expect(
      correr({
        tareas: [tarea('a', 8, { contratistaId: 'c1' })],
        ocupacionAjena: [ajena('T')],
      }).conflictos,
    ).toHaveLength(1);
    expect(
      correr({
        tareas: [
          tarea('a', 4, { modalidad: 'TURNO_TARDE', contratistaId: 'c1' }),
        ],
        ocupacionAjena: [ajena('M', true)],
      }).conflictos,
    ).toHaveLength(1);
  });

  it('el sábado admite una sola obra', () => {
    const r = correr({
      ancla: '2026-12-19',
      tareas: [
        tarea('a', 5, { modalidad: 'TURNO_MANANA', contratistaId: 'c1' }),
      ],
      ocupacionAjena: [ajena('S', false, '2026-12-19')],
    });
    expect(r.conflictos).toHaveLength(1);
  });

  it('otro contratista o la misma obra no generan conflicto', () => {
    const r = correr({
      tareas: [
        tarea('a', 4, { modalidad: 'TURNO_MANANA', contratistaId: 'c1' }),
        tarea('b', 4, { modalidad: 'TURNO_MANANA', contratistaId: 'c1' }),
      ],
      ocupacionAjena: [{ ...ajena('M'), contratistaId: 'c2' }],
    });
    expect(r.conflictos).toEqual([]);
  });
});
