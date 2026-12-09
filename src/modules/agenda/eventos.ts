/** Eventos de la cita por outbox (plan §6). Los consumen recordatorios y Google Calendar. */
export const EVENTOS_CITA = {
  agendada: 'cita.agendada',
  reprogramada: 'cita.reprogramada',
  cancelada: 'cita.cancelada',
  realizada: 'cita.realizada',
} as const;

export type EventoCita = { citaId: string };
export type EventoReprogramacion = { citaId: string; nuevaCitaId: string };

/** Puerto opcional de horarios ocupados (lo provee google-calendar, CA-4.7). */
export const OCUPADOS = 'OcupadosPort';
export type Bloque = { inicio: Date; fin: Date };
export interface OcupadosPort {
  /** Bloques ocupados del calendario de la persona; [] si no hay conexión o falla. */
  de(usuarioId: string, desde: Date, hasta: Date): Promise<Bloque[]>;
}

export const COLA_RECORDATORIOS = 'recordatorios';
export const idRecordatorio = (citaId: string) => `recordatorio-${citaId}`;
