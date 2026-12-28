/**
 * Eventos de terminaciones (plan 013 §6.8), por el outbox. Payload solo con
 * ids; clave `terminaciones-obra-<obraId>` (N-022). Cada tópico tiene su
 * consumidor (N-031): `terminaciones-avisos` para todos y `google-calendar`
 * para los de visitas.
 */
export const EVENTOS_TERMINACIONES = {
  seleccionEnviada: 'terminaciones.seleccion-enviada',
  eleccion: 'terminaciones.eleccion',
  seleccionReabierta: 'terminaciones.seleccion-reabierta',
  comentario: 'terminaciones.comentario',
  visitaAgendada: 'terminaciones.visita-agendada',
  visitaModificada: 'terminaciones.visita-modificada',
  visitaCancelada: 'terminaciones.visita-cancelada',
} as const;

export const claveObraTerminaciones = (obraId: string) =>
  `terminaciones-obra-${obraId}`;

/** seleccion-enviada, eleccion y seleccion-reabierta. */
export type EventoSeleccion = { seleccionId: string };

export type EventoComentario = { comentarioId: string };

/** visita-agendada, visita-modificada y visita-cancelada. */
export type EventoVisita = { visitaId: string };

/** Cola BullMQ del barrido horario de recordatorios (CA-2.2, CA-5.1b). */
export const COLA_TERMINACIONES = 'terminaciones';
