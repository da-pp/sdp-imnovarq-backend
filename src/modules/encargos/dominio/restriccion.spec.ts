import { describe, expect, it } from 'vitest';
import {
  type EncargoParaRestriccion,
  fechaVigente,
  primerDiaInstalacion,
  primerHabil,
} from './restriccion.js';

const enFabricacion = (
  fechaEntrega: string | null,
  tareaIds: string[],
): EncargoParaRestriccion => ({
  estado: 'EN_FABRICACION',
  fechaEntrega,
  entregadoDia: null,
  tareaIds,
});

const entregado = (
  fechaEntrega: string | null,
  entregadoDia: string,
  tareaIds: string[],
): EncargoParaRestriccion => ({
  estado: 'ENTREGADO',
  fechaEntrega,
  entregadoDia,
  tareaIds,
});

describe('fechaVigente de la entrega (014, H6)', () => {
  it.each([
    [enFabricacion('2027-03-15', []), '2027-03-15', 'no llegó: la programada'],
    [enFabricacion(null, []), null, 'sin fecha: a confirmar'],
    [
      entregado('2027-03-15', '2027-03-12', []),
      '2027-03-12',
      'llegó antes: el día de recepción',
    ],
    [
      entregado('2027-03-15', '2027-03-19', []),
      '2027-03-19',
      'llegó después: el día de recepción',
    ],
    [
      entregado(null, '2027-03-19', []),
      '2027-03-19',
      'llegó sin fecha programada',
    ],
  ] as const)('%o → %s (%s)', (encargo, esperada, _caso) => {
    expect(fechaVigente(encargo)).toBe(esperada);
  });
});

describe('primerDiaInstalacion: el día siguiente a la entrega vigente (014, CA-3.3)', () => {
  it('en fabricación: el día siguiente a la fecha programada', () => {
    const r = primerDiaInstalacion(
      [{ tareaId: 't1', estado: 'PLANIFICADA' }],
      [enFabricacion('2027-03-12', ['t1'])],
    );
    expect(r).toEqual(new Map([['t1', '2027-03-13']]));
  });

  it.each([
    ['2027-03-10', '2027-03-11', 'recibido antes de la programada'],
    ['2027-03-19', '2027-03-20', 'recibido después de la programada'],
  ])('entregado el %s: desde el %s (%s)', (dia, desde) => {
    const r = primerDiaInstalacion(
      [{ tareaId: 't1', estado: 'ASIGNADA' }],
      [entregado('2027-03-15', dia, ['t1'])],
    );
    expect(r.get('t1')).toBe(desde);
  });

  it('cruza el mes y el año', () => {
    const r = primerDiaInstalacion(
      [{ tareaId: 't1', estado: 'PLANIFICADA' }],
      [enFabricacion('2027-12-31', ['t1'])],
    );
    expect(r.get('t1')).toBe('2028-01-01');
  });

  it.each(['PLANIFICADA', 'ASIGNADA', 'ACEPTADA', 'RECHAZADA'] as const)(
    'una tarea %s (no empezada) se restringe',
    (estado) => {
      const r = primerDiaInstalacion(
        [{ tareaId: 't1', estado }],
        [enFabricacion('2027-03-12', ['t1'])],
      );
      expect(r.has('t1')).toBe(true);
    },
  );

  it.each([
    'EN_CURSO',
    'EN_REVISION',
    'BLOQUEADA',
    'CON_CORRECCIONES',
    'APROBADA',
    'PAGADA',
    'CANCELADA',
  ] as const)('una tarea %s no se mueve', (estado) => {
    const r = primerDiaInstalacion(
      [{ tareaId: 't1', estado }],
      [enFabricacion('2027-03-12', ['t1'])],
    );
    expect(r.size).toBe(0);
  });

  it('sin fecha de entrega (a confirmar) no restringe', () => {
    const r = primerDiaInstalacion(
      [{ tareaId: 't1', estado: 'PLANIFICADA' }],
      [enFabricacion(null, ['t1'])],
    );
    expect(r.size).toBe(0);
  });

  it('una tarea en dos encargos toma el día mayor', () => {
    const r = primerDiaInstalacion(
      [{ tareaId: 't1', estado: 'PLANIFICADA' }],
      [
        enFabricacion('2027-03-20', ['t1']),
        entregado('2027-03-10', '2027-03-11', ['t1']),
      ],
    );
    expect(r.get('t1')).toBe('2027-03-21');
  });

  it('solo las tareas de la instalación de cada encargo', () => {
    const r = primerDiaInstalacion(
      [
        { tareaId: 't1', estado: 'PLANIFICADA' },
        { tareaId: 't2', estado: 'PLANIFICADA' },
        { tareaId: 't3', estado: 'PLANIFICADA' },
      ],
      [
        enFabricacion('2027-03-12', ['t1']),
        enFabricacion('2027-04-01', ['t2']),
      ],
    );
    expect(r).toEqual(
      new Map([
        ['t1', '2027-03-13'],
        ['t2', '2027-04-02'],
      ]),
    );
  });

  it('una tarea vinculada que no llegó en la lista de tareas no aparece', () => {
    const r = primerDiaInstalacion([], [enFabricacion('2027-03-12', ['t9'])]);
    expect(r.size).toBe(0);
  });
});

describe('primerHabil: el día de instalación es hábil (CA-3.3, T019 R3)', () => {
  it.each([
    ['2027-03-08', [], '2027-03-08', 'un lunes hábil queda igual'],
    ['2027-03-06', [], '2027-03-08', 'sábado → lunes'],
    ['2027-03-07', [], '2027-03-08', 'domingo → lunes'],
    [
      '2027-03-06',
      ['2027-03-08'],
      '2027-03-09',
      'sábado con el lunes feriado → martes',
    ],
    [
      '2027-03-08',
      ['2027-03-08', '2027-03-09'],
      '2027-03-10',
      'dos feriados seguidos',
    ],
    ['2027-03-12', ['2027-03-12'], '2027-03-15', 'viernes feriado → lunes'],
  ])('%s con feriados %j → %s (%s)', (dia, feriados, esperado) => {
    expect(primerHabil(dia, new Set(feriados))).toBe(esperado);
  });
});
