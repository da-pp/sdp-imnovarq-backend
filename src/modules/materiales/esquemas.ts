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

const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'hora HH:MM');
const monto = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'monto con hasta 2 decimales')
  .refine((m) => Number(m) > 0, 'tiene que ser mayor a cero');

/** Fecha, franja y quién recibe (CA-3.2, CA-6.2, CA-6.3; H8). */
export const programacionEntrega = z
  .strictObject({
    fecha: dia,
    desde: hora,
    hasta: hora,
    /** CA-6.3: obligatorio si la franja queda fuera de los horarios permitidos. */
    motivoFueraReglamento: motivo.optional(),
    recibe: z.enum(['CONTRATISTA', 'ENCARGADO', 'CLIENTE', 'ARQUITECTA']),
    receptorUsuarioId: id.optional(),
    contactoExternoId: id.optional(),
  })
  .refine((p) => p.desde < p.hasta, {
    path: ['hasta'],
    message: 'tiene que ser después de «desde»',
  });
export type ProgramacionEntrega = z.infer<typeof programacionEntrega>;

/** CA-3.1: pedidos aprobados de una obra, proveedor, monto, moneda y quién paga. */
export const nuevaCompra = z.strictObject({
  id: id.describe('Id generado en el cliente (idempotencia, Const. VI)'),
  pedidoIds: z.array(id).min(1).max(200),
  proveedor: z.string().trim().min(1).max(200),
  monto,
  moneda: z.enum(['ARS', 'USD']),
  paga: z.enum(['ESTUDIO', 'CLIENTE']),
  comprobanteId: id.optional(),
  entrega: programacionEntrega,
});
export type NuevaCompra = z.infer<typeof nuevaCompra>;

export const cambioComprobante = z.strictObject({ version, comprobanteId: id });
export type CambioComprobante = z.infer<typeof cambioComprobante>;

export const filtroCompras = z.strictObject({
  obraId: id.optional(),
  moneda: z.enum(['ARS', 'USD']).optional(),
  desde: dia.optional(),
  hasta: dia.optional(),
});
export type FiltroCompras = z.infer<typeof filtroCompras>;
