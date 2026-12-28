// Spec 009: cuerpos de las acciones sobre materiales (plan §6).
import { z } from 'zod';

const id = z.uuid();
const version = z
  .number()
  .int()
  .min(0)
  .describe('Versión leída de la entidad (bloqueo optimista)');
const motivo = z.string().trim().min(3).max(1000);
const dia = z.iso.date();
export const cantidad = z
  .string()
  .trim()
  .regex(/^\d{1,9}(\.\d{1,3})?$/, 'cantidad con hasta 3 decimales')
  .refine((c) => Number(c) > 0, 'tiene que ser mayor a cero');

/** Un pedido de material (007 CA-3.2, 009 CA-1.1). */
export const pedidoMaterial = z.strictObject({
  id: id.optional().describe('Id generado en el cliente (idempotencia)'),
  material: z.string().trim().min(1).max(200),
  cantidad,
  unidad: z.string().trim().min(1).max(30).optional(),
  fechaNecesaria: dia,
  nota: z.string().trim().min(1).max(500).optional(),
});
export type PedidoMaterialEntrada = z.infer<typeof pedidoMaterial>;

export const nuevosPedidos = z.strictObject({
  pedidos: z
    .array(
      pedidoMaterial.extend({ id: id.describe('Id generado en el cliente') }),
    )
    .min(1)
    .max(100),
});
export type NuevosPedidos = z.infer<typeof nuevosPedidos>;

export const filtroMisPedidos = z.strictObject({ tareaId: id });
export type FiltroMisPedidos = z.infer<typeof filtroMisPedidos>;

export const edicionPedido = z.strictObject({ version, cantidad });
export type EdicionPedido = z.infer<typeof edicionPedido>;

export const aprobacionPedido = z.strictObject({
  version,
  cantidad: cantidad.optional(),
});
export type AprobacionPedido = z.infer<typeof aprobacionPedido>;

export const rechazoPedido = z.strictObject({ version, motivo });
export type RechazoPedido = z.infer<typeof rechazoPedido>;
