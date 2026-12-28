// Spec 014: cuerpos de encargos (plan §6.5).
import { z } from 'zod';

const version = z.number().int().min(0);

/** PATCH /encargos/:id/proveedor (H2). */
export const cambioProveedor = z.strictObject({
  version,
  proveedorId: z.uuid(),
});
export type CambioProveedor = z.output<typeof cambioProveedor>;

const dia = z.iso.date();
const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'hora HH:MM');
const motivo = z.string().trim().min(1).max(500);

/** PATCH /encargos/:id/entrega (CA-3.2, CA-3.4, H6): programar o reprogramar con motivo. */
export const reprogramacion = z
  .strictObject({
    version,
    fecha: dia,
    desde: hora.optional(),
    hasta: hora.optional(),
    motivo,
  })
  .refine((c) => (c.desde === undefined) === (c.hasta === undefined), {
    path: ['hasta'],
    message: 'la franja va con «desde» y «hasta», o sin ninguna',
  })
  .refine((c) => !c.desde || !c.hasta || c.desde < c.hasta, {
    path: ['hasta'],
    message: 'tiene que ser después de «desde»',
  });
export type Reprogramacion = z.output<typeof reprogramacion>;

/** POST /encargos/:id/recibir (H6): fecha de hoy o anterior; por defecto, hoy. */
export const recepcion = z.strictObject({
  version,
  fecha: dia.optional(),
});
export type Recepcion = z.output<typeof recepcion>;

/** PUT /encargos/:id/instalaciones (CA-3.2, H5): reemplaza los vínculos manuales. */
export const instalaciones = z.strictObject({
  version,
  tareaIds: z
    .array(z.uuid())
    .max(50)
    .refine((ids) => new Set(ids).size === ids.length, 'tareas repetidas'),
});
export type Instalaciones = z.output<typeof instalaciones>;

const idDelCliente = z
  .uuid()
  .describe(
    'Id generado en el cliente (UUID). Con el mismo id y el mismo cuerpo, el alta devuelve el registro existente (200); con otro cuerpo, 409 ID_EN_USO',
  );

/** POST /encargos/:id/documentos (CA-4.1, H11). */
export const nuevoDocumento = z.strictObject({
  id: idDelCliente,
  tipo: z.enum(['PLANO', 'ESPECIFICACION']),
  titulo: z.string().trim().min(1).max(200),
  archivoId: z
    .uuid()
    .describe(
      'Archivo subido por tus (encargo-documento, entidadId = encargo)',
    ),
  reemplazaId: z
    .uuid()
    .optional()
    .describe('Documento del encargo que este reemplaza (queda Reemplazado)'),
});
export type NuevoDocumento = z.output<typeof nuevoDocumento>;

const monto = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'monto con hasta 2 decimales')
  .refine((m) => /[1-9]/.test(m), 'tiene que ser mayor a cero');

/** POST /encargos/:id/pagos-proveedor (CA-5.1, H9). */
export const nuevoPagoProveedor = z.strictObject({
  id: idDelCliente,
  monto,
  moneda: z.enum(['ARS', 'USD']).describe('Libre: el margen va por moneda'),
  fecha: dia.describe('De hoy o anterior (Argentina)'),
  medio: z.enum(['TRANSFERENCIA', 'EFECTIVO']),
  comprobanteId: z
    .uuid()
    .describe(
      'Comprobante subido por tus (encargo-pago-proveedor, entidadId = encargo)',
    ),
  notas: z.string().trim().max(500).optional(),
});
export type NuevoPagoProveedor = z.output<typeof nuevoPagoProveedor>;

/** POST /pagos-proveedor/:id/anular (H9). */
export const anulacionPago = z.strictObject({ version, motivo });
export type AnulacionPago = z.output<typeof anulacionPago>;
