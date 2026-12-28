// Spec 013 (CA-6.1, regla 5, N-061): la lista de compras de la obra no se
// guarda; se consolida de los pedidos de la 009, las elecciones (con la venta
// del catálogo adentro) y las compras directas del cliente. Puro.
import type {
  EstadoCompraEleccion,
  EstadoEntrega,
  EstadoPedidoMaterial,
  EstadoVenta,
  ViaCompraEleccion,
} from '../../../generated/prisma/enums.js';

export type EstadoLista = EstadoCompraEleccion;

export type VentaEnLista = { id: string; total: string; estado: EstadoVenta };

/** Fechas como texto ordenable ("AAAA-MM-DD" o ISO), o null. */
type Fecha = string | null;

export type PedidoParaLista = {
  id: string;
  descripcion: string;
  detalle: string | null;
  estado: EstadoPedidoMaterial;
  fecha: Fecha;
};

export type EleccionParaLista = {
  seleccionId: string;
  descripcion: string;
  detalle: string | null;
  estadoCompra: EstadoCompraEleccion;
  via: ViaCompraEleccion | null;
  fecha: Fecha;
  venta: VentaEnLista | null;
};

/** Entregas DIRECTA de la 009. */
export type DirectaParaLista = {
  id: string;
  descripcion: string;
  detalle: string | null;
  estado: EstadoEntrega;
  fecha: Fecha;
};

export type ItemLista = {
  origen: 'PEDIDO' | 'ELECCION' | 'COMPRA_DIRECTA';
  id: string;
  descripcion: string;
  detalle: string | null;
  estado: EstadoLista;
  via: ViaCompraEleccion | null;
  fecha: Fecha;
  venta: VentaEnLista | null;
  enlace:
    { pedidoId: string } | { seleccionId: string } | { entregaId: string };
};

export type ListaCompras = {
  items: ItemLista[];
  resumen: { porComprar: number; comprado: number; entregado: number };
};

/** PEDIDO y RECHAZADO quedan fuera. */
const DE_PEDIDO: Partial<Record<EstadoPedidoMaterial, EstadoLista>> = {
  APROBADO: 'POR_COMPRAR',
  COMPRADO: 'COMPRADO',
  ENTREGADO: 'ENTREGADO',
};

/** CANCELADA queda fuera. */
const DE_DIRECTA: Partial<Record<EstadoEntrega, EstadoLista>> = {
  EN_TRANSITO: 'COMPRADO',
  CON_FALTANTES: 'COMPRADO',
  RECIBIDO: 'ENTREGADO',
};

const ORDEN: readonly EstadoLista[] = ['POR_COMPRAR', 'COMPRADO', 'ENTREGADO'];

/** Por estado; dentro del estado, por fecha (sin fecha al final) y por id. */
function comparar(a: ItemLista, b: ItemLista): number {
  const e = ORDEN.indexOf(a.estado) - ORDEN.indexOf(b.estado);
  if (e !== 0) return e;
  if (a.fecha !== b.fecha) {
    if (a.fecha === null) return 1;
    if (b.fecha === null) return -1;
    return a.fecha < b.fecha ? -1 : 1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function consolidar(p: {
  pedidos: readonly PedidoParaLista[];
  elecciones: readonly EleccionParaLista[];
  directas: readonly DirectaParaLista[];
}): ListaCompras {
  const items: ItemLista[] = [];
  for (const x of p.pedidos) {
    const estado = DE_PEDIDO[x.estado];
    if (estado)
      items.push({
        origen: 'PEDIDO',
        id: x.id,
        descripcion: x.descripcion,
        detalle: x.detalle,
        estado,
        via: null,
        fecha: x.fecha,
        venta: null,
        enlace: { pedidoId: x.id },
      });
  }
  for (const x of p.elecciones)
    items.push({
      origen: 'ELECCION',
      id: x.seleccionId,
      descripcion: x.descripcion,
      detalle: x.detalle,
      estado: x.estadoCompra,
      via: x.via,
      fecha: x.fecha,
      venta: x.venta,
      enlace: { seleccionId: x.seleccionId },
    });
  for (const x of p.directas) {
    const estado = DE_DIRECTA[x.estado];
    if (estado)
      items.push({
        origen: 'COMPRA_DIRECTA',
        id: x.id,
        descripcion: x.descripcion,
        detalle: x.detalle,
        estado,
        via: null,
        fecha: x.fecha,
        venta: null,
        enlace: { entregaId: x.id },
      });
  }
  items.sort(comparar);
  const contar = (e: EstadoLista) => items.filter((i) => i.estado === e).length;
  return {
    items,
    resumen: {
      porComprar: contar('POR_COMPRAR'),
      comprado: contar('COMPRADO'),
      entregado: contar('ENTREGADO'),
    },
  };
}
