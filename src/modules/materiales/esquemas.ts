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
const programacionBase = z.strictObject({
  fecha: dia,
  desde: hora,
  hasta: hora,
  /** CA-6.3: obligatorio si la franja queda fuera de los horarios permitidos. */
  motivoFueraReglamento: motivo.optional(),
  recibe: z.enum(['CONTRATISTA', 'ENCARGADO', 'CLIENTE', 'ARQUITECTA']),
  receptorUsuarioId: id.optional(),
  contactoExternoId: id.optional(),
});
const franjaOrdenada = {
  check: (p: { desde: string; hasta: string }) => p.desde < p.hasta,
  error: { path: ['hasta'], message: 'tiene que ser después de «desde»' },
};
export const programacionEntrega = programacionBase.refine(
  franjaOrdenada.check,
  franjaOrdenada.error,
);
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
  solicitudId: id
    .optional()
    .describe(
      'Solicitud de aprobación del cliente, aprobada y sin usar (012 CA-2.4); solo si paga el cliente',
    ),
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

export const reprogramacion = programacionBase
  .extend({ version })
  .refine(franjaOrdenada.check, franjaOrdenada.error);
export type Reprogramacion = z.infer<typeof reprogramacion>;

/** CA-4.1 a 4.3: Recibido con foto, o Con faltantes por pedido (H4). */
export const recepcion = z.discriminatedUnion('resultado', [
  z.strictObject({
    version,
    resultado: z.literal('RECIBIDO'),
    fotoIds: z.array(id).max(50),
  }),
  z.strictObject({
    version,
    resultado: z.literal('CON_FALTANTES'),
    fotoIds: z.array(id).max(50),
    faltantes: z
      .array(
        z.strictObject({
          /** Obligatorio salvo en una compra directa, que no tiene pedidos (T029). */
          pedidoId: id.optional(),
          detalle: z.string().trim().min(1).max(500),
          devolver: z.boolean().optional(),
        }),
      )
      .min(1)
      .max(200),
  }),
]);
export type Recepcion = z.infer<typeof recepcion>;

export const habilitacionInicio = z.strictObject({ tareaId: id, motivo });
export type HabilitacionInicio = z.infer<typeof habilitacionInicio>;

export const cancelacionEntrega = z.strictObject({ version, motivo });
export type CancelacionEntrega = z.infer<typeof cancelacionEntrega>;

/** CA-7.1: la compra directa del cliente: dónde, qué, factura y entrega; sin monto. */
export const compraDirecta = z
  .strictObject({
    id: id.describe('Id generado en el cliente (idempotencia, Const. VI)'),
    proveedor: z.string().trim().min(1).max(200),
    descripcion: z.string().trim().min(1).max(1000),
    facturaId: id.optional(),
    fecha: dia,
    desde: hora,
    hasta: hora,
    motivoFueraReglamento: motivo.optional(),
    contactoExternoId: id.optional(),
  })
  .refine((p) => p.desde < p.hasta, {
    path: ['hasta'],
    message: 'tiene que ser después de «desde»',
  });
export type CompraDirecta = z.infer<typeof compraDirecta>;
