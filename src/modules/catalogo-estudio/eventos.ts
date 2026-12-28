/**
 * Eventos del catálogo del estudio (plan 013 §6.8), por el outbox. Payload solo
 * con ids; clave `venta-<ventaId>` (N-022). Solo se declaran: se emiten recién
 * con sus consumidores (`catalogo-estudio-avisos` y `catalogo-estudio-recibos`,
 * T009), para que ningún tópico quede sin consumidor (N-031).
 */
export const EVENTOS_CATALOGO_ESTUDIO = {
  ventaCreada: 'catalogo-estudio.venta-creada',
  comprobanteSubido: 'catalogo-estudio.comprobante-subido',
  comprobanteRechazado: 'catalogo-estudio.comprobante-rechazado',
  pagoValidado: 'catalogo-estudio.pago-validado',
} as const;

export const claveVenta = (ventaId: string) => `venta-${ventaId}`;

export type EventoVentaCreada = { ventaId: string };

/** comprobante-subido, comprobante-rechazado y pago-validado. */
export type EventoPagoVenta = { pagoId: string };
