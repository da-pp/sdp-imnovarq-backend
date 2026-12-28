/**
 * Eventos de caja chica (plan 011 §6.6), por el outbox. Payload solo con ids.
 * Clave `caja-chica-<fondoId>` (N-022). Consumidor: `caja-chica-avisos`
 * (email al responsable; T011).
 */
export const EVENTOS_CAJA_CHICA = {
  gastoRechazado: 'caja-chica.gasto-rechazado',
  reintegroRegistrado: 'caja-chica.reintegro-registrado',
} as const;

export const claveFondo = (fondoId: string) => `caja-chica-${fondoId}`;

export type EventoGastoRechazado = { gastoId: string };

export type EventoReintegroRegistrado = { reintegroId: string };
