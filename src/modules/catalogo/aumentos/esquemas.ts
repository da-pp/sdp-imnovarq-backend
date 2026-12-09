import { z } from 'zod';

export const CAMPOS = ['costoMo', 'precioMo', 'costoMat', 'precioMat'] as const;

/** CA-2.1: porcentaje positivo sobre los campos elegidos de los rubros elegidos. */
export const aumento = z.strictObject({
  rubroIds: z.array(z.uuid()).min(1).max(200),
  porcentaje: z
    .string()
    .trim()
    .regex(/^\d{1,4}(\.\d{1,3})?$/, 'porcentaje como texto, hasta 3 decimales')
    .refine((v) => /[1-9]/.test(v), 'tiene que ser mayor que cero'),
  campos: z.array(z.enum(CAMPOS)).min(1).max(4),
});

/** CA-2.4: borradores elegidos para tomar los precios nuevos. */
export const actualizarPrecios = z.strictObject({
  ids: z.array(z.uuid()).min(1).max(200),
});

export type Aumento = z.output<typeof aumento>;
export type ActualizarPrecios = z.output<typeof actualizarPrecios>;
