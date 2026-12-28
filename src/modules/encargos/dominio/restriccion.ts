// Spec 014 (CA-3.3, H6): una tarea de instalación no empieza antes del día de
// obra siguiente a la entrega del encargo. Devuelve el primer día calendario
// posible; el motor de la 006 salta al siguiente día con turnos. Puro, como
// materiales/dominio/restriccion.ts (la lista de estados se copia, no se importa).
import type {
  EstadoEncargo,
  EstadoTarea,
} from '../../../generated/prisma/enums.js';
import { diaSemana, sumarDias } from '../../cronograma/motor/calendario.js';

type Dia = string;

export type EncargoParaRestriccion = {
  estado: EstadoEncargo;
  /** Vigente (programada o reprogramada); null = a confirmar. */
  fechaEntrega: Dia | null;
  /** Día (Argentina) de la recepción. */
  entregadoDia: Dia | null;
  /** Tareas de instalación: de partida más las vinculadas a mano. */
  tareaIds: readonly string[];
};

export type TareaParaRestriccion = { tareaId: string; estado: EstadoTarea };

/** Solo se mueven las tareas que todavía no empezaron. */
const MOVIBLES: readonly EstadoTarea[] = [
  'PLANIFICADA',
  'ASIGNADA',
  'ACEPTADA',
  'RECHAZADA',
];

/** El día de recepción si llegó; si no, la fecha vigente. */
export const fechaVigente = (e: EncargoParaRestriccion): Dia | null =>
  e.estado === 'ENTREGADO' ? e.entregadoDia : e.fechaEntrega;

/** Si una tarea está en dos encargos, gana el día mayor. */
export function primerDiaInstalacion(
  tareas: readonly TareaParaRestriccion[],
  encargos: readonly EncargoParaRestriccion[],
): Map<string, Dia> {
  const movibles = new Set(
    tareas.filter((t) => MOVIBLES.includes(t.estado)).map((t) => t.tareaId),
  );
  const r = new Map<string, Dia>();
  for (const e of encargos) {
    const vigente = fechaVigente(e);
    if (!vigente) continue;
    const desde = sumarDias(vigente, 1);
    for (const id of e.tareaIds) {
      if (!movibles.has(id)) continue;
      const actual = r.get(id);
      if (!actual || desde > actual) r.set(id, desde);
    }
  }
  return r;
}

/** El primer día hábil desde `d` (incluido): lunes a viernes sin feriados. */
export function primerHabil(d: Dia, feriados: ReadonlySet<Dia>): Dia {
  let x = d;
  while (['SAB', 'DOM'].includes(diaSemana(x)) || feriados.has(x))
    x = sumarDias(x, 1);
  return x;
}
