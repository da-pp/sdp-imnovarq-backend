// Spec 010: cuerpos y filtros de pagos y anticipos (plan §6.3). Solo pesos y
// tareas enteras: no hay moneda ni montos por tarea (regla 6, CA-8.4).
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
const tareaIds = z
  .array(id)
  .min(1)
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length, 'hay tareas repetidas')
  .describe('Tareas Aprobada del contratista; se pagan enteras (CA-8.4)');

export const filtroAPagar = z.strictObject({ contratistaId: id.optional() });
export type FiltroAPagar = z.infer<typeof filtroAPagar>;

export const propuestaPago = z.strictObject({ contratistaId: id, tareaIds });
export type PropuestaPago = z.infer<typeof propuestaPago>;

/** POST /pagos-contratistas (CA-8.2). El monto lo calcula el sistema. */
export const nuevoPago = z.strictObject({
  id: idDelCliente,
  contratistaId: id,
  tareaIds,
  descuentos: z
    .array(z.strictObject({ anticipoId: id, monto }))
    .max(100)
    .default([])
    .describe('Cuánto descontar de cada anticipo (CA-9.2)'),
  medio,
  fecha: dia,
  comprobanteId: id
    .optional()
    .describe(
      'Archivo subido por tus (pago-contratista-comprobante); obligatorio si el monto es mayor que 0 (H21)',
    ),
});
export type NuevoPago = z.infer<typeof nuevoPago>;

export const filtroPagos = z.strictObject({
  contratistaId: id.optional(),
  desde: dia.optional(),
  hasta: dia.optional(),
});
export type FiltroPagos = z.infer<typeof filtroPagos>;

/** POST /anticipos (CA-9.1). */
export const nuevoAnticipo = z.strictObject({
  id: idDelCliente,
  contratistaId: id,
  obraId: id,
  tareaId: id.optional(),
  monto,
  medio,
  fecha: dia,
  comprobanteId: id.describe(
    'Archivo subido por tus (pago-contratista-comprobante)',
  ),
  nota: z.string().trim().min(1).max(300).optional(),
});
export type NuevoAnticipo = z.infer<typeof nuevoAnticipo>;

export const filtroAnticipos = z.strictObject({
  contratistaId: id.optional(),
  pendientes: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true')
    .describe('Solo los anticipos con saldo'),
});
export type FiltroAnticipos = z.infer<typeof filtroAnticipos>;
