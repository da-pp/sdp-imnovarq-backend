/** Tópicos del outbox de la spec 004 (plan §6). */
export const EVENTOS_COBROS = {
  cuotaHabilitada: 'cobros.cuota-habilitada',
  comprobanteSubido: 'cobros.comprobante-subido',
  comprobanteRechazado: 'cobros.comprobante-rechazado',
  cuotaPagada: 'cobros.cuota-pagada',
  senaValidada: 'cobros.sena-validada',
  adicionalValidado: 'cobros.adicional-validado',
  cuotaVencida: 'cobros.cuota-vencida',
  planModificado: 'cobros.plan-modificado',
  reciboEmitido: 'cobros.recibo-emitido',
} as const;

export type EventoCuota = { cuotaId: string };

/** Cola de BullMQ de la spec 004: recibos en PDF y el barrido diario. */
export const COLA_COBROS = 'cobros';
