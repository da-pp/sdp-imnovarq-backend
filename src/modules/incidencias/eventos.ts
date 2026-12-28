import type {
  CriticidadIncidencia,
  TipoIncidencia,
} from '../../generated/prisma/enums.js';

/**
 * Eventos de incidencias (plan 015 §6.7), por el outbox. Payload solo con ids
 * y enums; clave `incidencia-<id>`. Todos tienen el consumidor
 * `incidencias-avisos` (N-031).
 */
export const EVENTOS_INCIDENCIAS = {
  abierta: 'incidencias.abierta',
  asignada: 'incidencias.asignada',
  resuelta: 'incidencias.resuelta',
  reabierta: 'incidencias.reabierta',
  cerrada: 'incidencias.cerrada',
} as const;

export const claveIncidencia = (incidenciaId: string) =>
  `incidencia-${incidenciaId}`;

/**
 * `usuarioId`: quien hizo la acción (no recibe su propio aviso, H12).
 * `responsableId` en asignada, resuelta y reabierta; `anteriorId` al reasignar.
 */
export type EventoIncidencia = {
  obraId: string;
  incidenciaId: string;
  tipo: TipoIncidencia;
  criticidad: CriticidadIncidencia;
  usuarioId: string;
  responsableId?: string | null;
  anteriorId?: string | null;
};
