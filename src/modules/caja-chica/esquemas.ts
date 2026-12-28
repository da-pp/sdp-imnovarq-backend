// Spec 011: cuerpos de caja chica (plan §6). Solo pesos: no hay moneda (regla 5).
import { z } from 'zod';

const id = z.uuid();
const dia = z.iso.date();
const medio = z.enum(['TRANSFERENCIA', 'EFECTIVO']);
const monto = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'monto con hasta 2 decimales')
  .refine((m) => /[1-9]/.test(m), 'tiene que ser mayor a cero');
const idDelCliente = id.describe(
  'Id generado en el cliente (UUID). Con el mismo id y el mismo cuerpo, el alta devuelve el registro existente (200); con otro cuerpo, 409 ID_EN_USO',
);
const texto = (max: number) => z.string().trim().min(1).max(max);
const comprobanteId = id.describe(
  'Archivo subido por tus (caja-chica-comprobante, entidadId = obra)',
);

/** POST /caja-chica/fondos (CA-1.1). */
export const nuevoFondo = z.strictObject({
  id: idDelCliente,
  obraId: id,
  responsableId: id.describe(
    'Arquitecta, Administración o Diseñador con cuenta activa (regla 6)',
  ),
  monto,
  fecha: dia,
  comprobanteId,
});
export type NuevoFondo = z.infer<typeof nuevoFondo>;

/** POST /caja-chica/fondos/:id/ampliaciones (CA-1.2). */
export const nuevaAmpliacion = z.strictObject({
  id: idDelCliente,
  monto,
  fecha: dia,
  comprobanteId,
  nota: texto(300).optional(),
});
export type NuevaAmpliacion = z.infer<typeof nuevaAmpliacion>;

/** PATCH /caja-chica/fondos/:id (H3). */
export const cambioResponsable = z.strictObject({
  version: z.number().int().min(0),
  responsableId: id,
});
export type CambioResponsable = z.infer<typeof cambioResponsable>;

/** POST /caja-chica/fondos/:id/gastos (CA-2.1). Sin recibo no hay gasto (regla 1). */
export const nuevoGasto = z.strictObject({
  id: idDelCliente,
  concepto: texto(200),
  monto,
  fecha: dia,
  proveedor: texto(200),
  reciboId: id.describe(
    'Foto o PDF subido por tus (caja-chica-recibo, entidadId = obra) por el responsable',
  ),
});
export type NuevoGasto = z.infer<typeof nuevoGasto>;

/** POST /caja-chica/gastos/:id/aprobar (CA-3.1, H2: motivo opcional). */
export const aprobacionGasto = z.strictObject({
  version: z.number().int().min(0),
  motivo: z.string().trim().min(1).max(2000).optional(),
});
export type AprobacionGasto = z.infer<typeof aprobacionGasto>;

/** POST /caja-chica/gastos/:id/rechazar (CA-3.1, CA-3.2: motivo obligatorio). */
export const rechazoGasto = z.strictObject({
  version: z.number().int().min(0),
  motivo: z.string().trim().min(1).max(2000),
});
export type RechazoGasto = z.infer<typeof rechazoGasto>;

/** POST /caja-chica/fondos/:id/reintegros (CA-4.1, H6: monto = suma de los gastos). */
export const nuevoReintegro = z.strictObject({
  id: idDelCliente,
  gastoIds: z
    .array(id)
    .min(1)
    .max(100)
    .refine((ids) => new Set(ids).size === ids.length, 'hay gastos repetidos')
    .describe('Gastos Aprobado del fondo; se reintegran enteros'),
  medio,
  fecha: dia,
  comprobanteId,
});
export type NuevoReintegro = z.infer<typeof nuevoReintegro>;

/** GET /caja-chica/gastos/:id/recibo?miniatura=true. */
export const filtroRecibo = z.strictObject({
  miniatura: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true')
    .describe(
      'La miniatura WebP de la foto (404 mientras se genera o si es PDF)',
    ),
});
export type FiltroRecibo = z.infer<typeof filtroRecibo>;
