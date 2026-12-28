/**
 * Eventos de tareas (plan 007 §6), por el outbox. Todos tienen consumidor
 * (regla de N-022). Clave `tarea-<id>` para que los de una tarea vayan en orden;
 * el envío de asignaciones usa `envio-<id>`.
 */
export const EVENTOS_TAREAS = {
  asignacionesEnviadas: 'tareas.asignaciones-enviadas',
  aceptada: 'tareas.aceptada',
  rechazada: 'tareas.rechazada',
  entregada: 'tareas.entregada',
  aprobada: 'tareas.aprobada',
  conCorrecciones: 'tareas.con-correcciones',
  bloqueada: 'tareas.bloqueada',
  desbloqueada: 'tareas.desbloqueada',
  reasignada: 'tareas.reasignada',
} as const;

/** Cola de BullMQ de tareas: barrido horario (recordatorio de 24 h y horas de bloqueo). */
export const COLA_TAREAS = 'tareas';

/** CA-2.3: un email por contratista con todas sus tareas. */
export type AsignacionesEnviadas = {
  obraId: string;
  envioId: string;
  items: { tareaId: string; contratistaId: string; asignacionId: string }[];
};

/** Aceptada, rechazada, entregada, con correcciones, bloqueada o desbloqueada. */
export type EventoTarea = {
  obraId: string;
  tareaId: string;
  contratistaId: string | null;
  usuarioId: string | null;
  motivo?: string | null;
  /** 015: el bloqueo o desbloqueo viene de esta incidencia (sin el aviso de la 007, H12). */
  incidenciaId?: string | null;
};

/** CA-6.2: avisos al cliente, a Administración y al contratista. */
export type TareaAprobada = EventoTarea & {
  fotosPublicadas: number;
  /** % de avance de la obra después de aprobar (CA-11.1). */
  avance: string | null;
};

/** CA-9.1: el nuevo y el anterior reciben aviso. */
export type TareaReasignada = EventoTarea & {
  anteriorId: string | null;
  motivo: string;
};
