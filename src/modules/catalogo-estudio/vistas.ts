// Spec 013 (plan §6.7): proyecciones del catálogo del estudio. Copian los
// campos: nunca se devuelven modelos de Prisma ni Decimal (D-015). Al cliente
// nunca le llegan costo, margen, proveedor, producto ni ids internos (regla 1).
import type { Prisma } from '../../generated/prisma/client.js';
import { dec, texto } from '../presupuestos/dominio/decimal.js';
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
