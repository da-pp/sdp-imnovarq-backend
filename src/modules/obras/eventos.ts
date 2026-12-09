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
} as const;

export type EventoObra = {
  obraId: string;
  presupuestoId: string;
  clienteId: string;
  motivo?: string;
};
