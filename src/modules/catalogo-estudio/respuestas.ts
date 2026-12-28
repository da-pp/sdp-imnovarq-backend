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
