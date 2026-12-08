/** Tópicos del outbox de la spec 003 (plan §6.1). */
export const EVENTOS_PRESUPUESTO = {
  enviado: 'presupuesto.enviado',
  visto: 'presupuesto.visto',
  aceptado: 'presupuesto.aceptado',
  cambiosSolicitados: 'presupuesto.cambios-solicitados',
  vencido: 'presupuesto.vencido',
  planConfirmado: 'presupuesto.plan-confirmado',
} as const;
