/**
 * Eventos de materiales (plan 009 §6.5), por el outbox. Todos tienen consumidor
 * (N-022). Clave `materiales-obra-<obraId>` para que vayan en orden por obra;
 * la constancia para la 012 usa `compra-<id>` para no trabar a nadie.
 */
export const EVENTOS_MATERIALES = {
  pedidosCargados: 'materiales.pedidos-cargados',
  pedidoRechazado: 'materiales.pedido-rechazado',
  entregaProgramada: 'materiales.entrega-programada',
  entregaReprogramada: 'materiales.entrega-reprogramada',
  entregaRecibida: 'materiales.entrega-recibida',
  entregaCancelada: 'materiales.entrega-cancelada',
  compraDirectaRegistrada: 'materiales.compra-directa-registrada',
  compraClienteRegistrada: 'materiales.compra-cliente-registrada',
} as const;

/** Los que mueven el cronograma (CA-5.1): el consumidor `cronograma` recalcula la obra. */
export const EVENTOS_QUE_RECALCULAN = [
  EVENTOS_MATERIALES.entregaProgramada,
  EVENTOS_MATERIALES.entregaReprogramada,
  EVENTOS_MATERIALES.entregaRecibida,
  EVENTOS_MATERIALES.entregaCancelada,
] as const;

export const claveObraMateriales = (obraId: string) =>
  `materiales-obra-${obraId}`;
export const claveCompra = (compraId: string) => `compra-${compraId}`;

/** Pedidos nuevos de una tarea (al aceptar o después): un aviso por lote (CA-1.2). */
export type EventoPedidosCargados = {
  obraId: string;
  tareaId: string;
  pedidoIds: string[];
  usuarioId: string;
};

export type EventoPedidoRechazado = {
  obraId: string;
  tareaId: string;
  pedidoId: string;
  motivo: string;
  usuarioId: string;
};

/** Programada, reprogramada, recibida o cancelada. */
export type EventoEntrega = {
  obraId: string;
  entregaId: string;
  usuarioId: string | null;
};

/** Constancia para la cuenta del cliente (CA-3.4); la 012 suma su consumidor. */
export type EventoCompraCliente = {
  compraId: string;
  obraId: string;
  monto: string;
  moneda: 'ARS' | 'USD';
  comprobanteId: string | null;
};
