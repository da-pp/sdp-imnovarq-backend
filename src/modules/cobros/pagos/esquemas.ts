import { z } from 'zod';
import { idDelCliente } from '../../../common/idempotencia.js';
import { MedioPago, Moneda } from '../../../generated/prisma/enums.js';

/** CA-4.1: campos del formulario multipart del pago manual. */
export const pagoManual = z.object({
  id: idDelCliente,
  cuotaId: z.uuid(),
  monto: z
    .string()
    .trim()
    .regex(/^\d{1,12}(\.\d{1,2})?$/, 'monto como texto, con hasta 2 decimales')
    .refine((m) => Number(m) > 0, 'el monto debe ser mayor a cero'),
  moneda: z.enum(Moneda),
  medio: z.enum(MedioPago),
  fechaAcreditacion: z.iso.date(),
});
export type PagoManual = z.infer<typeof pagoManual>;
