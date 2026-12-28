// Spec 013 (plan §6.7): proyecciones del catálogo del estudio. Copian los
// campos: nunca se devuelven modelos de Prisma ni Decimal (D-015). Al cliente
// nunca le llegan costo, margen, proveedor, producto ni ids internos (regla 1).
import type { Prisma } from '../../generated/prisma/client.js';
import { nombreCliente } from '../cobros/vistas.js';
import { aDia, aDiaONull } from '../cronograma/dias.js';
import {
  CERO,
  dec,
  restar,
  sumar,
  texto,
} from '../presupuestos/dominio/decimal.js';
import { margen } from './dominio/margen.js';

/** Decimal de Prisma (o texto) con dos decimales, sin pasar por float. */
export const monto = (v: { toString(): string }) => texto(dec(v.toString()));

// ── Producto ─────────────────────────────────────────────────────────────────

export const INCLUDE_PRODUCTO = {
  fotos: {
    orderBy: [{ orden: 'asc' }, { id: 'asc' }],
    select: { archivoId: true, archivo: { select: { miniaturaKey: true } } },
  },
} satisfies Prisma.ProductoCatalogoInclude;

export type ProductoConFotos = Prisma.ProductoCatalogoGetPayload<{
  include: typeof INCLUDE_PRODUCTO;
}>;

/** Producto para la Arquitecta (plan §6.1): con costo, margen y proveedor. */
export const productoVista = (p: ProductoConFotos) => ({
  id: p.id,
  nombre: p.nombre,
  descripcion: p.descripcion,
  categoria: p.categoria,
  medidas: p.medidas,
  precioVenta: monto(p.precioVenta),
  costo: monto(p.costo),
  margen: margen(p.precioVenta, p.costo),
  proveedor: p.proveedor,
  estado: p.estado,
  fotos: p.fotos.map((f) => ({
    archivoId: f.archivoId,
    miniatura: Boolean(f.archivo.miniaturaKey),
  })),
  version: p.version,
});

// ── Pago ─────────────────────────────────────────────────────────────────────

type PagoBase = Prisma.PagoVentaGetPayload<object>;

const instante = (d: Date | null) => d?.toISOString() ?? null;

/** Recibo REC del pago validado, o null. */
export const reciboDe = (p: PagoBase) =>
  p.reciboNumero !== null
    ? {
        numero: p.reciboNumero,
        emitidoEn: instante(p.reciboEmitidoEn ?? p.revisadoEn ?? p.createdAt)!,
      }
    : null;

/** Pago de una venta (plan §6.4): sin ids de usuarios (Const. II). */
export const pagoVista = (p: PagoBase) => ({
  id: p.id,
  estado: p.estado,
  monto: monto(p.monto),
  fecha: aDia(p.fecha),
  fechaAcreditacion: aDiaONull(p.fechaAcreditacion),
  medio: p.medio,
  motivo: p.motivoRechazo,
  recibo: reciboDe(p),
  version: p.version,
});

// ── Venta ────────────────────────────────────────────────────────────────────

const POR_ALTA = [{ createdAt: 'asc' }, { id: 'asc' }] as const;

export const INCLUDE_VENTA = {
  lineas: { orderBy: [...POR_ALTA] },
  pagos: { orderBy: [...POR_ALTA] },
  obra: { select: { id: true, nombre: true } },
  cliente: { select: { nombre: true, apellido: true, razonSocial: true } },
} satisfies Prisma.VentaInclude;

export type VentaConDetalle = Prisma.VentaGetPayload<{
  include: typeof INCLUDE_VENTA;
}>;

/** Recibo del pago validado de la venta (hay uno solo, H7). */
const reciboVenta = (v: VentaConDetalle) =>
  v.pagos.find((p) => p.estado === 'VALIDADO')?.reciboNumero ?? null;

const margenVenta = (v: { total: Monto; costo: Monto }) =>
  texto(restar(dec(v.total.toString()), dec(v.costo.toString())));

type Monto = { toString(): string };

/** Venta para la Arquitecta y Administración (CA-4.3): con costo y margen. */
export const ventaEstudioVista = (v: VentaConDetalle) => ({
  id: v.id,
  obra: { id: v.obra.id, nombre: v.obra.nombre },
  cliente: { nombre: nombreCliente(v.cliente) },
  lineas: v.lineas.map((l) => ({
    descripcion: l.descripcion,
    cantidad: monto(l.cantidad),
    precioUnitario: monto(l.precioUnitario),
    costoUnitario: monto(l.costoUnitario),
  })),
  total: monto(v.total),
  costo: monto(v.costo),
  margen: margenVenta(v),
  estado: v.estado,
  creadaEn: v.createdAt.toISOString(),
  cobradaEn: instante(v.cobradaEn),
  recibo: reciboVenta(v),
});

/** Detalle para el estudio: la venta con sus pagos. */
export const ventaEstudioDetalle = (v: VentaConDetalle) => ({
  ...ventaEstudioVista(v),
  pagos: v.pagos.map(pagoVista),
});

/** Venta para el cliente (regla 1): sin costo, margen, producto ni proveedor. */
export const ventaClienteVista = (v: VentaConDetalle) => ({
  id: v.id,
  descripcion: v.lineas[0]?.descripcion ?? '',
  cantidad: v.lineas[0] ? monto(v.lineas[0].cantidad) : '0.00',
  total: monto(v.total),
  estado: v.estado,
  pagos: v.pagos.map(pagoVista),
});

/** Resumen de las ventas cobradas (CA-4.3): Σ total, Σ costo y margen exactos. */
export function resumenCobradas(
  vs: readonly { estado: string; total: Monto; costo: Monto }[],
) {
  let total = CERO;
  let costo = CERO;
  for (const v of vs.filter((x) => x.estado === 'COBRADA')) {
    total = sumar(total, dec(v.total.toString()));
    costo = sumar(costo, dec(v.costo.toString()));
  }
  return {
    total: texto(total),
    costo: texto(costo),
    margen: texto(restar(total, costo)),
  };
}
