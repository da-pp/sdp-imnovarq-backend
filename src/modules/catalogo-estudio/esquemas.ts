// Spec 013: cuerpos del catálogo del estudio (plan §6.1, §6.4). Montos en ARS
// como texto con hasta dos decimales (regex de cobros/comprobantes/esquemas.ts).
import { z } from 'zod';

const id = z.uuid();
const version = z.number().int().min(0);
const MONTO = /^\d{1,12}(\.\d{1,2})?$/;
/** Mayor a cero. */
const monto = z
  .string()
  .trim()
  .regex(MONTO, 'monto con hasta 2 decimales')
  .refine((m) => /[1-9]/.test(m), 'tiene que ser mayor a cero');
/** Cero o más. */
const montoOCero = z
  .string()
  .trim()
  .regex(MONTO, 'monto con hasta 2 decimales');
const idDelCliente = id.describe(
  'Id generado en el cliente (UUID). Con el mismo id y el mismo cuerpo, el alta devuelve el registro existente (200); con otro cuerpo, 409 ID_EN_USO',
);
const texto = (max: number) => z.string().trim().min(1).max(max);
const opcional = (max: number) => texto(max).nullable().optional();

export const categoria = z.enum([
  'BANO',
  'COCINA',
  'ILUMINACION',
  'ACCESORIOS',
  'REVESTIMIENTOS',
]);
export const estadoProducto = z.enum(['ACTIVO', 'INACTIVO']);

/** POST /catalogo-estudio/productos (CA-3.1). */
export const nuevoProducto = z.strictObject({
  id: idDelCliente,
  nombre: texto(200),
  descripcion: opcional(1000),
  categoria,
  medidas: opcional(200),
  precioVenta: monto.describe('Precio de venta en ARS'),
  costo: montoOCero.describe('Costo en ARS (nunca se muestra al cliente)'),
  proveedor: texto(200),
});
export type NuevoProducto = z.infer<typeof nuevoProducto>;

/** PATCH /catalogo-estudio/productos/:id: hacia adelante (N-064). */
export const edicionProducto = z.strictObject({
  version,
  nombre: texto(200).optional(),
  descripcion: opcional(1000),
  categoria: categoria.optional(),
  medidas: opcional(200),
  precioVenta: monto.optional(),
  costo: montoOCero.optional(),
  proveedor: texto(200).optional(),
  estado: estadoProducto.optional(),
});
export type EdicionProducto = z.infer<typeof edicionProducto>;

/** GET /catalogo-estudio/productos?categoria&estado&q. */
export const filtroProductos = z.strictObject({
  categoria: categoria.optional(),
  estado: estadoProducto.optional(),
  q: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe('Busca en el nombre'),
});
export type FiltroProductos = z.infer<typeof filtroProductos>;

/** ?miniatura=true en las fotos. */
export const filtroFoto = z.strictObject({
  miniatura: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true')
    .describe('La miniatura WebP (404 mientras se genera)'),
});
export type FiltroFoto = z.infer<typeof filtroFoto>;
