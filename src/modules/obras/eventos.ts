/**
 * Eventos de la obra (plan 005 §6), por el outbox. Cada uno con clave propia
 * (`obra-…`): un tópico sin consumidor no retiene a los de otra clave (N-009).
 */
export const EVENTOS_OBRAS = {
  creada: 'obra.creada',
  iniciada: 'obra.iniciada',
  suspendida: 'obra.suspendida',
  reanudada: 'obra.reanudada',
  cancelada: 'obra.cancelada',
  /** T036: la constancia de devolución, en segundo plano. */
  devolucionRegistrada: 'obras.devolucion-registrada',
} as const;

/** Cola de trabajos de obras: el barrido diario de recordatorios del checklist. */
export const COLA_OBRAS = 'obras';

export type EventoObra = {
  obraId: string;
  presupuestoId: string;
  clienteId: string;
  motivo?: string;
};
