import { z } from 'zod';

/** Campos del formulario multipart del comprobante (CA-1.2). */
export const subida = z.object({
  monto: z
    .string()
    .trim()
    .regex(/^\d{1,12}(\.\d{1,2})?$/, 'monto como texto, con hasta 2 decimales')
    .refine((m) => Number(m) > 0, 'el monto debe ser mayor a cero'),
  fecha: z.iso.date(),
});
export type Subida = z.infer<typeof subida>;
