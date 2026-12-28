// Spec 007, T005: máquina de estados de la tarea (.sdd/base/estados.md).
import {
  ABIERTAS,
  ACEPTADAS,
  CANCELABLES,
  type AccionTarea,
  type EstadoTarea,
  editableAlcance,
  editablePlanos,
  editablePlan,
  eliminable,
  obraPermite,
  siguiente,
} from './estados.js';

const ESTADOS: EstadoTarea[] = [
  'PLANIFICADA',
  'ASIGNADA',
  'ACEPTADA',
  'RECHAZADA',
  'EN_CURSO',
  'BLOQUEADA',
  'EN_REVISION',
  'CON_CORRECCIONES',
  'APROBADA',
  'PAGADA',
  'CANCELADA',
];

/** Las transiciones de estados.md, por acción: [desde, hacia]. */
const PERMITIDAS: [AccionTarea, EstadoTarea, EstadoTarea][] = [
  ['ENVIAR', 'PLANIFICADA', 'ASIGNADA'],
  ['ACEPTAR', 'ASIGNADA', 'ACEPTADA'],
  ['RECHAZAR', 'ASIGNADA', 'RECHAZADA'],
  ['REASIGNAR', 'ASIGNADA', 'ASIGNADA'],
  ['REASIGNAR', 'ACEPTADA', 'ASIGNADA'],
  ['REASIGNAR', 'RECHAZADA', 'ASIGNADA'],
  ['REASIGNAR', 'EN_CURSO', 'ASIGNADA'],
  ['REASIGNAR', 'BLOQUEADA', 'ASIGNADA'],
  ['REASIGNAR', 'EN_REVISION', 'ASIGNADA'],
  ['REASIGNAR', 'CON_CORRECCIONES', 'ASIGNADA'],
  ['INICIAR', 'ACEPTADA', 'EN_CURSO'],
  ['BLOQUEAR', 'EN_CURSO', 'BLOQUEADA'],
  ['DESBLOQUEAR', 'BLOQUEADA', 'EN_CURSO'],
  ['ENTREGAR', 'EN_CURSO', 'EN_REVISION'],
  ['ENTREGAR', 'CON_CORRECCIONES', 'EN_REVISION'],
  ['APROBAR', 'EN_REVISION', 'APROBADA'],
  ['PEDIR_CORRECCIONES', 'EN_REVISION', 'CON_CORRECCIONES'],
  ['PAGAR', 'APROBADA', 'PAGADA'],
  ...(
    [
      'PLANIFICADA',
      'ASIGNADA',
      'ACEPTADA',
      'RECHAZADA',
      'EN_CURSO',
      'BLOQUEADA',
      'EN_REVISION',
      'CON_CORRECCIONES',
    ] as EstadoTarea[]
  ).map(
    (e) =>
      ['CANCELAR', e, 'CANCELADA'] as [AccionTarea, EstadoTarea, EstadoTarea],
  ),
];

const ACCIONES = [...new Set(PERMITIDAS.map((p) => p[0]))];

describe('Máquina de estados de la tarea', () => {
  it.each(PERMITIDAS)('%s desde %s → %s', (accion, desde, hacia) => {
    expect(siguiente(desde, accion)).toBe(hacia);
  });

  it('todo par acción-estado que no está en estados.md se rechaza', () => {
    for (const accion of ACCIONES)
      for (const estado of ESTADOS) {
        const ok = PERMITIDAS.some((p) => p[0] === accion && p[1] === estado);
        if (!ok)
          expect(siguiente(estado, accion), `${accion} ${estado}`).toBeNull();
      }
  });

  it('Cancelada es final y Aprobada/Pagada no se cancelan', () => {
    for (const accion of ACCIONES)
      expect(siguiente('CANCELADA', accion)).toBeNull();
    expect(CANCELABLES).not.toContain('APROBADA');
    expect(CANCELABLES).not.toContain('PAGADA');
  });

  it('el bloqueo solo desde En curso (CA-8.4)', () => {
    expect(ESTADOS.filter((e) => siguiente(e, 'BLOQUEAR') !== null)).toEqual([
      'EN_CURSO',
    ]);
  });

  it('abiertas para la baja del contratista y aceptadas para ver la obra', () => {
    expect(ABIERTAS).not.toContain('RECHAZADA');
    expect(ABIERTAS).not.toContain('PLANIFICADA');
    expect(ABIERTAS).toContain('CON_CORRECCIONES');
    expect(ACEPTADAS).not.toContain('ASIGNADA');
    expect(ACEPTADAS).not.toContain('CANCELADA');
    expect(ACEPTADAS).toContain('PAGADA');
  });

  it('guardas de la obra (CA-4.1, CA-9.1, plan S2)', () => {
    expect(obraPermite('PENDIENTE_DE_INICIO', 'INICIAR')).toBe(false);
    expect(obraPermite('SUSPENDIDA', 'INICIAR')).toBe(false);
    expect(obraPermite('EN_CURSO', 'INICIAR')).toBe(true);
    for (const a of ['ENVIAR', 'REASIGNAR', 'ACEPTAR', 'APROBAR'] as const) {
      expect(obraPermite('PENDIENTE_DE_INICIO', a)).toBe(true);
      expect(obraPermite('SUSPENDIDA', a)).toBe(true);
      expect(obraPermite('FINALIZADA', a)).toBe(false);
      expect(obraPermite('CANCELADA', a)).toBe(false);
    }
    expect(obraPermite('SUSPENDIDA', 'ENTREGAR')).toBe(false);
  });

  it('las tareas aprobadas se pagan con la obra en cualquier estado, también cancelada (010 H19)', () => {
    for (const o of [
      'PENDIENTE_DE_INICIO',
      'EN_CURSO',
      'SUSPENDIDA',
      'FINALIZADA',
      'EN_GARANTIA',
      'CERRADA',
      'CANCELADA',
    ] as const)
      expect(obraPermite(o, 'PAGAR')).toBe(true);
  });

  it('eliminar y editar el plan solo en Planificada', () => {
    expect(eliminable('PLANIFICADA', 0)).toBe(true);
    expect(eliminable('PLANIFICADA', 1)).toBe(false);
    expect(eliminable('ASIGNADA', 0)).toBe(false);
    expect(editablePlan('PLANIFICADA')).toBe(true);
    expect(editablePlan('ASIGNADA')).toBe(false);
    expect(editableAlcance('RECHAZADA')).toBe(true);
    expect(editableAlcance('ACEPTADA')).toBe(false);
    expect(editableAlcance('EN_CURSO')).toBe(false);
    expect(editablePlanos('EN_CURSO')).toBe(true);
    expect(editablePlanos('APROBADA')).toBe(false);
  });
});
