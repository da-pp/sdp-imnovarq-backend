// Spec 013 (plan §6.7): esquemas de respuesta (OpenAPI) del catálogo del
// estudio. Montos como texto con dos decimales; todos strictObject.
import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';

const monto = z.string().regex(/^-?\d+\.\d{2}$/);

const productoBase = z.strictObject({
  id: z.uuid(),
  nombre: z.string(),
  descripcion: z.string().nullable(),
  categoria: z.enum([
    'BANO',
    'COCINA',
    'ILUMINACION',
    'ACCESORIOS',
    'REVESTIMIENTOS',
  ]),
  medidas: z.string().nullable(),
  precioVenta: monto,
  costo: monto,
  margen: z
    .strictObject({
      monto: monto.describe('precio − costo'),
      porcentaje: z
        .string()
        .nullable()
        .describe('(precio − costo) / precio, en por ciento con 2 decimales'),
    })
    .describe('Calculado, nunca guardado (CA-3.2)'),
  proveedor: z.string(),
  estado: z.enum(['ACTIVO', 'INACTIVO']),
  fotos: z.array(
    z.strictObject({
      archivoId: z.uuid(),
      miniatura: z.boolean().describe('Si la miniatura WebP ya está'),
    }),
  ),
  version: z.number().int(),
});

export const producto = esquema(
  'ProductoCatalogoEstudio',
  productoBase,
  'Producto del catálogo del estudio, con costo y margen, para la Arquitecta (CA-3.1, CA-3.2)',
);

export const productos = esquema(
  'ProductosCatalogoEstudio',
  z.array(productoBase),
  'Productos del catálogo del estudio (plan §6.1)',
);

// ── Ventas y pagos (plan §6.4, §6.7) ─────────────────────────────────────────

const dia = z.iso.date();
const instante = z.iso.datetime();
const estadoVenta = z.enum(['POR_COBRAR', 'COBRADA', 'ANULADA']);

const pagoBase = z.strictObject({
  id: z.uuid(),
  estado: z.enum(['SUBIDO', 'VALIDADO', 'RECHAZADO']),
  monto: monto.describe('El total de la venta (pago único, H7)'),
  fecha: dia,
  fechaAcreditacion: dia.nullable(),
  medio: z.enum(['TRANSFERENCIA', 'EFECTIVO']),
  motivo: z.string().nullable().describe('Motivo del rechazo'),
  recibo: z
    .strictObject({ numero: z.string(), emitidoEn: instante })
    .nullable()
    .describe('Recibo interno REC (serie compartida con la 004)'),
  version: z.number().int(),
});

const ventaEstudioBase = z.strictObject({
  id: z.uuid(),
  obra: z.strictObject({ id: z.uuid(), nombre: z.string() }),
  cliente: z.strictObject({ nombre: z.string() }),
  lineas: z.array(
    z.strictObject({
      descripcion: z.string(),
      cantidad: monto,
      precioUnitario: monto.describe('Congelado al ofrecer (N-064)'),
      costoUnitario: monto.describe('Costo del producto al elegir (N-064)'),
    }),
  ),
  total: monto,
  costo: monto,
  margen: monto.describe('total − costo'),
  estado: estadoVenta,
  creadaEn: instante,
  cobradaEn: instante.nullable(),
  recibo: z.string().nullable().describe('Número REC del pago validado'),
});

export const ventasEstudio = esquema(
  'VentasCatalogoEstudio',
  z.strictObject({
    ventas: z.array(ventaEstudioBase),
    resumen: z
      .strictObject({ total: monto, costo: monto, margen: monto })
      .describe('Σ de las ventas cobradas de la lista, exacto (CA-4.3)'),
  }),
  'Ventas del catálogo del estudio con costo, margen y resumen de cobradas, para el contador (CA-4.3)',
);

export const ventaEstudio = esquema(
  'VentaCatalogoEstudio',
  ventaEstudioBase.extend({ pagos: z.array(pagoBase) }),
  'Venta del catálogo con costo, margen y pagos, para la Arquitecta y Administración',
);

export const ventaCliente = esquema(
  'VentaCatalogoCliente',
  z.strictObject({
    id: z.uuid(),
    descripcion: z.string(),
    cantidad: monto,
    total: monto,
    estado: estadoVenta,
    pagos: z.array(pagoBase),
  }),
  'Venta del catálogo para el cliente: sin costo, margen ni producto (regla 1)',
);

export const venta = esquema(
  'VentaCatalogo',
  z.union([ventaEstudio, ventaCliente]),
  'Venta del catálogo con la proyección del rol (plan §6.7)',
);

export const pagoConVenta = esquema(
  'PagoVentaCatalogo',
  z.strictObject({
    pago: pagoBase,
    venta: z.strictObject({ id: z.uuid(), estado: estadoVenta }),
  }),
  'Pago de una venta del catálogo y el estado de la venta (CA-4.2)',
);

export const pagosVentaPanel = esquema(
  'PagosVentaCatalogo',
  z.array(
    z.strictObject({
      pago: pagoBase,
      venta: z.strictObject({
        id: z.uuid(),
        total: monto,
        descripcion: z.string(),
      }),
      obra: z.strictObject({ id: z.uuid(), nombre: z.string() }),
      cliente: z.strictObject({ nombre: z.string() }),
    }),
  ),
  'Pagos de ventas del catálogo por estado, para Administración (plan §6.4)',
);
