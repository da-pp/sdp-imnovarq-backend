import type { ContextoPeticion } from '../../../common/contexto.js';
import type { Prisma } from '../../../generated/prisma/client.js';

// Spec 009: lo que materiales necesita de specs posteriores. La 012 lo
// implementa (gastos-cliente/puertos/cuenta-cliente.real.ts) y lo exporta desde
// GastosClientePuertosModule (N-052).

export const APROBACION_COMPRA_CLIENTE = 'AprobacionCompraClientePort';

/**
 * 012 CA-2.4 (N-052): una compra que paga el cliente se carga en su cuenta
 * dentro de la misma transacción, después de crear la compra. Lanza un
 * ErrorNegocio (y la compra no se registra) si la cuenta de esa moneda no está
 * configurada o si supera el umbral sin una solicitud aprobada y sin usar.
 */
export interface AprobacionCompraClientePort {
  cargarCompra(
    tx: Prisma.TransactionClient,
    c: {
      compraId: string;
      obraId: string;
      monto: string;
      moneda: 'ARS' | 'USD';
      proveedor: string;
      solicitudId: string | null;
      materiales: string[];
      usuarioId: string;
      contexto?: ContextoPeticion;
    },
  ): Promise<void>;
}
