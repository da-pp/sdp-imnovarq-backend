// Spec 007: máquina de estados de la tarea (.sdd/base/estados.md). Pura: los
// servicios la usan para validar cada acción antes de escribir (Constitución IV).

export type EstadoTarea =
  | 'PLANIFICADA'
  | 'ASIGNADA'
  | 'ACEPTADA'
  | 'RECHAZADA'
  | 'EN_CURSO'
  | 'BLOQUEADA'
  | 'EN_REVISION'
  | 'CON_CORRECCIONES'
  | 'APROBADA'
  | 'PAGADA'
  | 'CANCELADA';

export type EstadoObra =
  | 'PENDIENTE_DE_INICIO'
  | 'EN_CURSO'
  | 'SUSPENDIDA'
  | 'FINALIZADA'
  | 'EN_GARANTIA'
  | 'CERRADA'
  | 'CANCELADA';

export type AccionTarea =
  | 'ENVIAR'
  | 'ACEPTAR'
  | 'RECHAZAR'
  | 'REASIGNAR'
  | 'INICIAR'
  | 'BLOQUEAR'
  | 'DESBLOQUEAR'
  | 'ENTREGAR'
  | 'APROBAR'
  | 'PEDIR_CORRECCIONES'
  | 'PAGAR'
  | 'CANCELAR';

/** Enviada y sin aprobar: se puede reasignar (CA-9.1) y cuenta como abierta. */
export const ENVIADAS_SIN_APROBAR: readonly EstadoTarea[] = [
  'ASIGNADA',
  'ACEPTADA',
  'RECHAZADA',
  'EN_CURSO',
  'BLOQUEADA',
  'EN_REVISION',
  'CON_CORRECCIONES',
];

/** Lo que se cancela con la obra; Aprobada y Pagada no (estados.md). */
export const CANCELABLES: readonly EstadoTarea[] = [
  'PLANIFICADA',
  ...ENVIADAS_SIN_APROBAR,
];

/** Tareas abiertas de un contratista: impiden su baja (001 CA-6.3). */
export const ABIERTAS: readonly EstadoTarea[] = ENVIADAS_SIN_APROBAR.filter(
  (e) => e !== 'RECHAZADA',
);

/** Aceptada o después (sin cancelar): el contratista ve la obra (CA-3.5). */
export const ACEPTADAS: readonly EstadoTarea[] = [
  'ACEPTADA',
  'EN_CURSO',
  'BLOQUEADA',
  'EN_REVISION',
  'CON_CORRECCIONES',
  'APROBADA',
  'PAGADA',
];

/** Cuentan en el avance (CA-11.1). */
export const TERMINADAS: readonly EstadoTarea[] = ['APROBADA', 'PAGADA'];

/** El cliente nunca ve estas (regla 9). */
export const OCULTAS_AL_CLIENTE: readonly EstadoTarea[] = [
  'RECHAZADA',
  'CON_CORRECCIONES',
];

const TABLA: Record<
  AccionTarea,
  { desde: readonly EstadoTarea[]; a: EstadoTarea }
> = {
  ENVIAR: { desde: ['PLANIFICADA'], a: 'ASIGNADA' },
  ACEPTAR: { desde: ['ASIGNADA'], a: 'ACEPTADA' },
  RECHAZAR: { desde: ['ASIGNADA'], a: 'RECHAZADA' },
  REASIGNAR: { desde: ENVIADAS_SIN_APROBAR, a: 'ASIGNADA' },
  INICIAR: { desde: ['ACEPTADA'], a: 'EN_CURSO' },
  BLOQUEAR: { desde: ['EN_CURSO'], a: 'BLOQUEADA' },
  DESBLOQUEAR: { desde: ['BLOQUEADA'], a: 'EN_CURSO' },
  ENTREGAR: { desde: ['EN_CURSO', 'CON_CORRECCIONES'], a: 'EN_REVISION' },
  APROBAR: { desde: ['EN_REVISION'], a: 'APROBADA' },
  PEDIR_CORRECCIONES: { desde: ['EN_REVISION'], a: 'CON_CORRECCIONES' },
  PAGAR: { desde: ['APROBADA'], a: 'PAGADA' },
  CANCELAR: { desde: CANCELABLES, a: 'CANCELADA' },
};

/** Estado destino, o null si la acción no se permite desde `estado`. */
export function siguiente(
  estado: EstadoTarea,
  accion: AccionTarea,
): EstadoTarea | null {
  const t = TABLA[accion];
  return t.desde.includes(estado) ? t.a : null;
}

/** Estados de obra en que se envía y se reasigna (CA-9.1, plan S2). */
export const OBRA_ASIGNABLE: readonly EstadoObra[] = [
  'PENDIENTE_DE_INICIO',
  'EN_CURSO',
  'SUSPENDIDA',
];

/**
 * Guarda de la obra para cada acción (plan S2): iniciar exige obra en curso
 * (CA-4.1) y bloquear también (CA-8.4; desde la 015 solo lo dispara una
 * incidencia Bloqueo de tarea por el puerto BLOQUEO_TAREAS); el resto se permite con la obra pendiente, en curso o suspendida.
 * Cancelar no se controla acá: la dispara la cancelación de la obra. Pagar se
 * permite en cualquier estado de la obra, también cancelada: el trabajo ya
 * está aprobado (010 H19, regla 2).
 */
export function obraPermite(obra: EstadoObra, accion: AccionTarea): boolean {
  if (accion === 'CANCELAR') return true;
  if (accion === 'INICIAR' || accion === 'BLOQUEAR' || accion === 'ENTREGAR')
    return obra === 'EN_CURSO';
  if (accion === 'PAGAR') return true;
  return OBRA_ASIGNABLE.includes(obra);
}

/** Una tarea sin enviar se puede eliminar del cronograma (estados.md). */
export const eliminable = (estado: EstadoTarea, asignaciones: number) =>
  estado === 'PLANIFICADA' && asignaciones === 0;

/** Solo en Planificada se edita el plan de la tarea (unir, dividir, previsto). */
export const editablePlan = (estado: EstadoTarea) => estado === 'PLANIFICADA';

/**
 * Ítems y monto se editan mientras ningún contratista los aceptó: en
 * Planificada, o en Rechazada antes de reasignar (N-027, T040).
 */
export const editableAlcance = (estado: EstadoTarea) =>
  estado === 'PLANIFICADA' || estado === 'RECHAZADA';

/** Los planos se agregan o quitan hasta que la tarea se aprueba. */
export const editablePlanos = (estado: EstadoTarea) =>
  !['APROBADA', 'PAGADA', 'CANCELADA'].includes(estado);
