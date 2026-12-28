/**
 * Eventos de gastos del cliente (plan 012 §6.8), por el outbox. Payload solo
 * con ids, salvo la reposición, que lleva montos para el email. Clave
 * `cuenta-cliente-<cuentaId>` (N-022). Cada tópico se emite recién cuando
 * existe su consumidor, para que ninguno quede sin consumir (N-031):
 * `gastos-cliente-avisos` (avisos/avisos.service.ts) nace con la reposición en
 * T008 y suma los de solicitudes y gastos en T010; los de movimientos y
 * `gastos-cliente-recibos` llegan con T011.
 */
export const EVENTOS_GASTOS_CLIENTE = {
  solicitudEnviada: 'gastos-cliente.solicitud-enviada',
  gastoPorAceptar: 'gastos-cliente.gasto-por-aceptar',
  respuestaCliente: 'gastos-cliente.respuesta-cliente',
  comprobanteSubido: 'gastos-cliente.comprobante-subido',
  comprobanteRechazado: 'gastos-cliente.comprobante-rechazado',
  pagoValidado: 'gastos-cliente.pago-validado',
  devolucionRegistrada: 'gastos-cliente.devolucion-registrada',
  reposicion: 'gastos-cliente.reposicion',
} as const;

export const claveCuenta = (cuentaId: string) => `cuenta-cliente-${cuentaId}`;

export type EventoSolicitudEnviada = { solicitudId: string };

export type EventoGastoPorAceptar = { gastoId: string };

export type EventoRespuestaCliente = {
  tipo: 'SOLICITUD' | 'GASTO';
  id: string;
};

/** comprobante-subido, comprobante-rechazado, pago-validado y devolucion-registrada. */
export type EventoMovimiento = { movimientoId: string };

/** CA-5.2: el fondo cruzó el mínimo; montos como texto decimal. */
export type EventoReposicion = {
  cuentaId: string;
  saldo: string;
  minimo: string;
};
