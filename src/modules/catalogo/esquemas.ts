import { z } from 'zod';
import { idDelCliente } from '../../common/idempotencia.js';

/**
 * Monto exacto: texto con hasta 12 enteros y 2 decimales (plan 003 §6.1). Un
 * número JSON se rechaza: los montos nunca pasan por float (Constitución).
 */
export const monto = z
  .string()
  .trim()
  .regex(
    /^\d{1,12}(\.\d{1,2})?$/,
    'monto no negativo, como texto, con hasta 2 decimales',
  );

/** Cantidad o rendimiento: hasta 9 enteros y 3 decimales. */
export const cantidad = z
  .string()
  .trim()
  .regex(
    /^\d{1,9}(\.\d{1,3})?$/,
    'número no negativo, como texto, con hasta 3 decimales',
  );

/** Porcentaje (0 a 100) con hasta 4 decimales. */
export const porcentaje = z
  .string()
  .trim()
  .regex(
    /^\d{1,3}(\.\d{1,4})?$/,
    'porcentaje como texto, con hasta 4 decimales',
  )
  .refine((v) => Number(v) <= 100, 'el porcentaje no puede superar 100');

const positivo = (s: z.ZodString) =>
  s.refine((v) => /[1-9]/.test(v), 'tiene que ser mayor que cero');

const texto = (max: number) => z.string().trim().min(1).max(max);

const camposRubro = {
  nombre: texto(100),
  etapaDefecto: texto(100),
  orden: z.number().int().min(0).max(10_000),
};
export const altaRubro = z
  .strictObject(camposRubro)
  .partial({ orden: true })
  .extend({ id: idDelCliente });
export const edicionRubro = z
  .strictObject(camposRubro)
  .partial()
  .refine((d) => Object.keys(d).length > 0, 'no hay cambios');

const camposItem = {
  rubroId: z.uuid(),
  descripcion: texto(300),
  unidad: texto(20),
  costoMo: monto,
  precioMo: monto,
  costoMat: monto,
  precioMat: monto,
  rendimiento: positivo(cantidad).nullable(),
};
/** CA-1.1. */
export const altaItem = z
  .strictObject(camposItem)
  .partial({ rendimiento: true })
  .extend({ id: idDelCliente });
export const edicionItem = z
  .strictObject(camposItem)
  .partial()
  .refine((d) => Object.keys(d).length > 0, 'no hay cambios');

export const filtroItems = z.strictObject({
  q: z.string().trim().max(100).optional(),
  rubroId: z.uuid().optional(),
  incluirInactivos: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export type AltaRubro = z.output<typeof altaRubro>;
export type EdicionRubro = z.output<typeof edicionRubro>;
export type AltaItem = z.output<typeof altaItem>;
export type EdicionItem = z.output<typeof edicionItem>;
export type FiltroItems = z.output<typeof filtroItems>;
