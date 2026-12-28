/**
 * Eventos de encargos a terceros (plan 014 §6.9), por el outbox. Payload solo
 * con ids y fechas; clave `encargos-obra-<obraId>` (N-022). Solo se declaran:
 * se emiten recién con sus consumidores (`cronograma`, `encargos-avisos` y
 * `google-calendar`, T009 a T011), para que ningún tópico quede sin
 * consumidor (N-031).
 */
export const EVENTOS_ENCARGOS = {
  activado: 'encargos.activado',
  entregaReprogramada: 'encargos.entrega-reprogramada',
  entregaRecibida: 'encargos.entrega-recibida',
  instalacionesCambiadas: 'encargos.instalaciones-cambiadas',
} as const;

/** Los que mueven el cronograma (CA-3.3, CA-3.4): el consumidor `cronograma` recalcula la obra. */
export const EVENTOS_ENCARGO_QUE_RECALCULAN = [
  EVENTOS_ENCARGOS.activado,
  EVENTOS_ENCARGOS.entregaReprogramada,
  EVENTOS_ENCARGOS.entregaRecibida,
  EVENTOS_ENCARGOS.instalacionesCambiadas,
] as const;

export const claveObraEncargos = (obraId: string) => `encargos-obra-${obraId}`;

/** activado (`usuarioId` nulo: lo hace el sistema), entrega-recibida e instalaciones-cambiadas. */
export type EventoEncargo = {
  obraId: string;
  encargoId: string;
  usuarioId: string | null;
};

/** Fechas `YYYY-MM-DD`; `fechaAnterior` nula en la primera programación de un encargo sin plazo. */
export type EventoEntregaReprogramada = {
  obraId: string;
  encargoId: string;
  fechaAnterior: string | null;
  fechaNueva: string;
  usuarioId: string;
};
