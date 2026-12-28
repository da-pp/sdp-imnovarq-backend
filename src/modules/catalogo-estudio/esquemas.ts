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

// ── Ventas y pagos (plan §6.4) ───────────────────────────────────────────────

const dia = z.iso.date();
const motivo = z.string().trim().min(1).max(2000);
const estadoVenta = z.enum(['POR_COBRAR', 'COBRADA', 'ANULADA']);

/** GET /catalogo-estudio/ventas?obraId&estado&desde&hasta (CA-4.3). */
export const filtroVentas = z.strictObject({
  obraId: id.optional(),
  estado: estadoVenta.optional(),
  desde: dia.optional().describe('Creadas desde ese día (Argentina)'),
  hasta: dia.optional().describe('Creadas hasta ese día inclusive (Argentina)'),
});
export type FiltroVentas = z.infer<typeof filtroVentas>;

/** POST /catalogo-estudio/ventas/:id/pagos (CA-4.2): pago único por el total. */
export const nuevoPagoVenta = z.strictObject({
  id: idDelCliente,
  fecha: dia.describe('Fecha de la transferencia (no futura)'),
  comprobanteId: id.describe(
    'Comprobante subido por tus (catalogo-venta-comprobante, entidadId = obra) por quien paga',
  ),
});
export type NuevoPagoVenta = z.infer<typeof nuevoPagoVenta>;

/** GET /catalogo-estudio/pagos?estado=SUBIDO. */
export const filtroPagosVenta = z.strictObject({
  estado: z
    .enum(['SUBIDO', 'VALIDADO', 'RECHAZADO'])
    .default('SUBIDO')
    .describe('Estado de los pagos; por defecto, los subidos'),
});
export type FiltroPagosVenta = z.infer<typeof filtroPagosVenta>;

/** POST /catalogo-estudio/pagos/:id/validar. */
export const validacionPagoVenta = z.strictObject({
  version,
  fechaAcreditacion: dia,
});
export type ValidacionPagoVenta = z.infer<typeof validacionPagoVenta>;

/** POST /catalogo-estudio/pagos/:id/rechazar: motivo obligatorio. */
export const rechazoPagoVenta = z.strictObject({ version, motivo });
export type RechazoPagoVenta = z.infer<typeof rechazoPagoVenta>;

/** POST /catalogo-estudio/ventas/:id/pagos-manuales (H7). */
export const nuevoPagoManualVenta = z.strictObject({
  id: idDelCliente,
  medio: z.enum(['TRANSFERENCIA', 'EFECTIVO']),
  fechaAcreditacion: dia,
  adjuntoId: id.describe(
    'Recibo firmado o comprobante subido por tus (catalogo-venta-comprobante) por Administración',
  ),
});
export type NuevoPagoManualVenta = z.infer<typeof nuevoPagoManualVenta>;
