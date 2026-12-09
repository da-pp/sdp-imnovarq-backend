import { z } from 'zod';
import { idDelCliente } from '../../../common/idempotencia.js';
import { EstadoComprobante } from '../../../generated/prisma/enums.js';

const montoPositivo = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'monto como texto, con hasta 2 decimales')
  .refine((m) => Number(m) > 0, 'el monto debe ser mayor a cero');

/** Campos del formulario multipart del comprobante (CA-1.2). */
export const subida = z.object({
  monto: montoPositivo,
  fecha: z.iso.date(),
});
export type Subida = z.infer<typeof subida>;

/** CA-2.2: lo efectivamente recibido y los comprobantes que lo respaldan. */
export const validacion = z.strictObject({
  id: idDelCliente.describe(
    'Id del pago generado en el cliente: el reintento con el mismo id y cuerpo devuelve el mismo pago (200)',
  ),
  version: z
    .number()
    .int()
    .min(0)
    .describe('Versión de la cuota que se revisó (bloqueo optimista)'),
  montoRecibido: montoPositivo,
  fechaAcreditacion: z.iso.date(),
  comprobantes: z.array(z.uuid()).min(1).max(20),
});
export type Validacion = z.infer<typeof validacion>;

export const rechazo = z.strictObject({
  motivo: z.string().trim().min(1).max(500),
});

export const filtro = z.strictObject({
  estado: z.enum(EstadoComprobante).optional(),
  cuotaId: z.uuid().optional(),
});
export type Filtro = z.infer<typeof filtro>;
