/** Tópicos del outbox de la spec 003 (plan §6.1). */
export const EVENTOS_PRESUPUESTO = {
  enviado: 'presupuesto.enviado',
  visto: 'presupuesto.visto',
  aceptado: 'presupuesto.aceptado',
  cambiosSolicitados: 'presupuesto.cambios-solicitados',
  vencido: 'presupuesto.vencido',
  planConfirmado: 'presupuesto.plan-confirmado',
} as const;

/** Cola de BullMQ de la spec 003: PDF, recordatorios y vencimientos. */
export const COLA_PRESUPUESTOS = 'presupuestos';
export const idTrabajo = {
  pdf: (presupuestoId: string) => `pdf-${presupuestoId}`,
  recordatorio: (presupuestoId: string) => `recordatorio-${presupuestoId}`,
  vencimiento: (presupuestoId: string) => `vencimiento-${presupuestoId}`,
};

export type EventoPresupuesto = {
  presupuestoId: string;
  version: number;
};
