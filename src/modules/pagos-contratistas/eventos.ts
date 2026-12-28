/**
 * Eventos de pagos a contratistas (plan 010 §6.6), por el outbox. Payload solo
 * con ids (regla 5). Clave `pago-contratista-<id>` (N-022). Consumidor:
 * `legajos-avisos` (email al contratista, aunque esté dado de baja; CA-8.3).
 */
export const EVENTOS_PAGOS_CONTRATISTAS = {
  pagoRegistrado: 'pagos-contratistas.pago-registrado',
} as const;

export const clavePagoContratista = (pagoId: string) =>
  `pago-contratista-${pagoId}`;

export type EventoPagoRegistrado = {
  pagoId: string;
  contratistaId: string;
};
