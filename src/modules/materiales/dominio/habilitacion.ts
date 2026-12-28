// Spec 009 regla 2 (CA-4.2, 4.4, 4.5; H2, H4): ¿la tarea puede iniciar? Puro.
import type {
  EstadoEntrega,
  EstadoPedidoMaterial,
} from '../../../generated/prisma/enums.js';

export type PedidoParaInicio = {
  id: string;
  estado: EstadoPedidoMaterial;
  /** Entregas en las que viajó el pedido, con la marca de faltante de esa línea. */
  entregas: { entregaId: string; estado: EstadoEntrega; faltante: boolean }[];
};

/**
 * Habilita si cada pedido no rechazado está entregado, o llegó con faltante en
 * una entrega sobre la que la Arquitecta marcó "Puede iniciar igual" para esta
 * tarea (`habilitadas`: ids de esas entregas). Sin pedidos no se exige nada.
 */
export function puedeIniciar(
  pedidos: readonly PedidoParaInicio[],
  habilitadas: ReadonlySet<string>,
): { ok: boolean; pendientes: string[] } {
  const pendientes = pedidos
    .filter((p) => p.estado !== 'RECHAZADO' && p.estado !== 'ENTREGADO')
    .filter(
      (p) =>
        !(
          p.estado === 'COMPRADO' &&
          p.entregas.some(
            (e) =>
              e.estado === 'CON_FALTANTES' &&
              e.faltante &&
              habilitadas.has(e.entregaId),
          )
        ),
    )
    .map((p) => p.id);
  return { ok: pendientes.length === 0, pendientes };
}
