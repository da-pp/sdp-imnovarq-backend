// T008 (spec 006): propuesta de tareas, duraciones y etapas desde el
// presupuesto aceptado. CA-1.1, CA-1.2, CA-1.4, CA-8.1; encargos (plan S2).
import { type ItemParaGenerar, proponer } from './reglas.js';

const item = (
  x: Partial<ItemParaGenerar> & Pick<ItemParaGenerar, 'id'>,
): ItemParaGenerar => ({
  ambienteId: 'coc',
  ambiente: 'Cocina',
  ambienteOrden: 1,
  rubroId: 'dem',
  rubro: 'Demolición',
  rubroOrden: 1,
  etapa: 'Demolición',
  cantidad: '10',
  rendimiento: '5',
  ...x,
});

const instalaciones = {
  rubroId: 'ins',
  rubro: 'Instalación eléctrica',
  rubroOrden: 3,
  etapa: 'Instalaciones',
};
const pintura = {
  rubroId: 'pin',
  rubro: 'Pintura',
  rubroOrden: 5,
  etapa: 'Terminaciones',
};

describe('Una tarea por rubro y ambiente (CA-1.1)', () => {
  it('agrupa los ítems del mismo rubro en el mismo ambiente', () => {
    const p = proponer({
      items: [
        item({ id: 'i1' }),
        item({ id: 'i2' }),
        item({
          id: 'i3',
          ambienteId: 'ban',
          ambiente: 'Baño',
          ambienteOrden: 2,
        }),
        item({ id: 'i4', ...pintura }),
      ],
    });
    expect(p.tareas.map((t) => [t.titulo, t.itemIds])).toEqual([
      ['Demolición – Cocina', ['i1', 'i2']],
      ['Demolición – Baño', ['i3']],
      ['Pintura – Cocina', ['i4']],
    ]);
    expect(p.tareas[0]).toMatchObject({
      rubroId: 'dem',
      ambienteId: 'coc',
      ambiente: 'Cocina',
    });
  });
});

describe('Duración = Σ(cantidad / rendimiento) × 8 (CA-1.2)', () => {
  it('suma los ítems de la tarea, en horas con dos decimales', () => {
    // 10/5 + 3/4 = 2.75 jornadas = 22 h.
    const p = proponer({
      items: [
        item({ id: 'i1' }),
        item({ id: 'i2', cantidad: '3', rendimiento: '4' }),
      ],
    });
    expect(p.tareas[0].horas).toBe('22.00');
  });

  it('redondea a centésimas de hora', () => {
    const p = proponer({
      items: [item({ id: 'i1', cantidad: '1', rendimiento: '3' })],
    });
    expect(p.tareas[0].horas).toBe('2.67');
  });

  it('si un ítem no tiene rendimiento (o es cero), la tarea queda sin duración', () => {
    const p = proponer({
      items: [
        item({ id: 'i1' }),
        item({ id: 'i2', rendimiento: null }),
        item({ id: 'i3', ...pintura, rendimiento: '0' }),
      ],
    });
    expect(p.tareas.map((t) => t.horas)).toEqual([null, null]);
  });
});

describe('Etapas y orden por defecto (CA-1.4, CA-8.1)', () => {
  const p = proponer({
    items: [
      item({ id: 'i4', ...pintura }),
      item({ id: 'i2', ...instalaciones }),
      item({ id: 'i1' }),
    ],
  });

  it('una etapa por etapa por defecto del rubro, ordenadas por el rubro', () => {
    expect(p.etapas.map((e) => e.nombre)).toEqual([
      'Demolición',
      'Instalaciones',
      'Terminaciones',
    ]);
    expect(p.etapas.map((e) => e.orden)).toEqual([1, 2, 3]);
  });

  it('las tareas siguen el orden de las etapas y quedan en la suya', () => {
    expect(p.tareas.map((t) => [t.titulo, t.etapa])).toEqual([
      ['Demolición – Cocina', 'Demolición'],
      ['Instalación eléctrica – Cocina', 'Instalaciones'],
      ['Pintura – Cocina', 'Terminaciones'],
    ]);
    expect(p.tareas.map((t) => t.orden)).toEqual([1, 2, 3]);
  });

  it('cada tarea depende de las de la etapa anterior (fin a inicio)', () => {
    const titulo = (clave: string) =>
      p.tareas.find((t) => t.clave === clave)?.titulo;
    expect(
      p.dependencias.map((d) => [titulo(d.predecesora), titulo(d.sucesora)]),
    ).toEqual([
      ['Demolición – Cocina', 'Instalación eléctrica – Cocina'],
      ['Instalación eléctrica – Cocina', 'Pintura – Cocina'],
    ]);
  });
});

describe('Encargos (plan S2)', () => {
  it('una tarea por partida aceptada, sin rubro ni duración, en una sola etapa', () => {
    const p = proponer({
      items: [],
      partidas: [
        { id: 'p1', numero: 1, titulo: 'Placard del dormitorio' },
        { id: 'p2', numero: 2, titulo: 'Mueble de baño' },
      ],
    });
    expect(p.etapas).toEqual([
      { clave: 'Trabajos', nombre: 'Trabajos', orden: 1 },
    ]);
    expect(
      p.tareas.map((t) => [t.titulo, t.rubroId, t.horas, t.itemIds]),
    ).toEqual([
      ['Placard del dormitorio', null, null, []],
      ['Mueble de baño', null, null, []],
    ]);
    expect(p.dependencias).toEqual([]);
  });
});
