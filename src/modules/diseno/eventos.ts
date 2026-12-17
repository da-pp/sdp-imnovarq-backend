/**
 * Eventos del diseño (plan 008 §6.3), por el outbox. Todos tienen consumidor
 * (N-022). Clave `diseno-amb-<ambienteId>` para versiones, observaciones y
 * ambientes; `diseno-obra-<obraId>` para el cierre y la reapertura.
 */
export const EVENTOS_DISENO = {
  porLiberar: 'diseno.version-por-liberar',
  devuelta: 'diseno.version-devuelta',
  publicada: 'diseno.version-publicada',
  listaParaAprobar: 'diseno.lista-para-aprobar',
  observacionCreada: 'diseno.observacion-creada',
  observacionDevuelta: 'diseno.observacion-devuelta',
  ambienteAprobado: 'diseno.ambiente-aprobado',
  ambienteReabierto: 'diseno.ambiente-reabierto',
  cerrado: 'diseno.cerrado',
  reabierto: 'diseno.reabierto',
} as const;

/** Cola de BullMQ del diseño: barrido horario del recordatorio (CA-6.5). */
export const COLA_DISENO = 'diseno';

export const claveAmbiente = (ambienteId: string) => `diseno-amb-${ambienteId}`;
export const claveObra = (obraId: string) => `diseno-obra-${obraId}`;

/** Eventos de una versión: por liberar, devuelta, publicada, lista para aprobar. */
export type EventoVersion = {
  obraId: string;
  ambienteId: string;
  versionId: string;
  usuarioId: string | null;
  comentario?: string | null;
};

/** Observación creada o devuelta (CA-3.3, CA-4.3). */
export type EventoObservacion = {
  obraId: string;
  ambienteId: string;
  versionId: string;
  marcadorId: string;
  usuarioId: string;
  comentario?: string | null;
};

/** Ambiente aprobado (CA-6.4) o reabierto (CA-8.1). */
export type EventoAmbiente = {
  obraId: string;
  ambienteId: string;
  versionId: string | null;
  usuarioId: string;
};

/** Diseño de la obra cerrado (CA-6.3) o reabierto (CA-8.1). */
export type EventoDisenoObra = {
  obraId: string;
  clienteId: string;
  disenadorId: string | null;
};
