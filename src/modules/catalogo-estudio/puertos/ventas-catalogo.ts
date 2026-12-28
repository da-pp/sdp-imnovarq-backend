// Spec 013 (plan §6.6, N-058): lo que el catálogo del estudio le ofrece a
// terminaciones, en un solo sentido (regla 2). Transaccional: cada método
// corre en la transacción de quien llama, que hace `outbox.notify()` después
// del commit. Orden de bloqueo: obra (`FOR SHARE`) → selección → producto
// (`FOR SHARE`) o venta (`FOR UPDATE`) → pago.
import type { ContextoPeticion } from '../../../common/contexto.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type {
  EstadoPagoVenta,
  EstadoProducto,
  EstadoVenta,
} from '../../../generated/prisma/enums.js';

export const VENTAS_CATALOGO = 'VentasCatalogoPort';

export type ProductoOfrecido = {
  nombre: string;
  medidas: string | null;
  /** Precio de venta unitario que la opción congela (N-064). */
  precioVenta: string;
};

export type NuevaVentaCatalogo = {
  obraId: string;
  clienteId: string;
  productoId: string;
  descripcion: string;
  cantidad: string;
  /** El precio congelado de la opción. */
  precioUnitario: string;
  /** Quien eligió. */
  usuarioId: string;
  contexto?: ContextoPeticion;
};

export type ResumenVentaCatalogo = {
  estado: EstadoVenta;
  total: string;
  pagoVivo: EstadoPagoVenta | null;
  recibo: string | null;
  /** El último pago (para la proyección de la selección, plan §6.7). */
  pago: {
    id: string;
    estado: EstadoPagoVenta;
    motivo: string | null;
    recibo: { numero: string; emitidoEn: string } | null;
  } | null;
};

/** Lo que terminaciones muestra de un producto ofrecido (regla 2: no lee las tablas del catálogo). */
export type ProductoCatalogo = {
  id: string;
  nombre: string;
  medidas: string | null;
  /** Costo unitario vigente, con dos decimales. */
  costo: string;
  estado: EstadoProducto;
  /** Fotos del producto, en su orden. */
  fotos: { archivoId: string; miniatura: boolean }[];
};

export interface VentasCatalogoPort {
  /** Al ofrecer (CA-4.1): producto ACTIVO con FOR SHARE, o 422 PRODUCTO_INACTIVO. */
  ofrecer(
    tx: Prisma.TransactionClient,
    productoId: string,
  ): Promise<ProductoOfrecido>;
  /**
   * Al elegir (CA-4.2): venta POR_COBRAR con una línea (costo unitario del
   * producto en ese momento, aunque esté INACTIVO, H6); audita y encola
   * `catalogo-estudio.venta-creada`. Devuelve el id de la venta.
   */
  crearVenta(
    tx: Prisma.TransactionClient,
    v: NuevaVentaCatalogo,
  ): Promise<string>;
  /** Al reabrir (H5): ANULADA con motivo; 409 VENTA_CON_COBRO si hay pago SUBIDO o VALIDADO. */
  anular(
    tx: Prisma.TransactionClient,
    ventaId: string,
    motivo: string,
    usuarioId: string,
    contexto?: ContextoPeticion,
  ): Promise<void>;
  /** Para las vistas y la lista: estado, total, pago y recibo por venta. */
  resumen(
    ventaIds: readonly string[],
    tx?: Prisma.TransactionClient,
  ): Promise<Map<string, ResumenVentaCatalogo>>;
  /** Para las vistas: los productos de las opciones de una lista, en una consulta. */
  productos(
    productoIds: readonly string[],
    tx?: Prisma.TransactionClient,
  ): Promise<Map<string, ProductoCatalogo>>;
  /** Si `archivoId` es una foto del producto (para servirla desde la opción). */
  esFotoDeProducto(productoId: string, archivoId: string): Promise<boolean>;
}
