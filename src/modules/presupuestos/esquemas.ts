import { z } from 'zod';
import { idDelCliente } from '../../common/idempotencia.js';
import { cantidad, monto, porcentaje } from '../catalogo/esquemas.js';

const texto = (max: number) => z.string().trim().min(1).max(max);
const lista = z.array(texto(300)).max(50);

/** Origen del presupuesto (CA-5.1). */
const origen = z.discriminatedUnion('tipo', [
  z.strictObject({ tipo: z.literal('BLANCO') }),
  z.strictObject({ tipo: z.literal('PLANTILLA'), plantillaId: z.uuid() }),
  z.strictObject({ tipo: z.literal('DUPLICADO'), presupuestoId: z.uuid() }),
  z.strictObject({
    tipo: z.literal('RELEVAMIENTO'),
    relevamientoId: z.uuid(),
  }),
]);

/** CA-5.1 a CA-5.3. Una obra es siempre en pesos (Constitución VII). */
export const altaPresupuesto = z
  .strictObject({
    id: idDelCliente,
    clienteId: z.uuid(),
    tipo: z.enum(['OBRA', 'ENCARGO']),
    moneda: z.enum(['ARS', 'USD']).optional(),
    objeto: texto(300),
    direccion: texto(300),
    obraId: z.uuid().optional(),
    /** Spec 014 (H2): proveedor del encargo, activo; solo con tipo ENCARGO. */
    proveedorId: z.uuid().optional(),
    origen,
  })
  .refine((d) => d.tipo === 'ENCARGO' || (d.moneda ?? 'ARS') === 'ARS', {
    path: ['moneda'],
    message: 'una obra se presupuesta en pesos',
  })
  .refine((d) => !d.proveedorId || d.tipo === 'ENCARGO', {
    path: ['proveedorId'],
    message: 'solo un encargo lleva proveedor',
  });

/** Entero positivo, como número o texto ("25"); null borra el valor. */
const entero = (max: number) =>
  z
    .union([z.number(), z.string().trim().regex(/^\d+$/).transform(Number)])
    .pipe(z.number().int().min(1).max(max))
    .nullable();

/**
 * Valores de {dias_entrega} y {meses_garantia} (plan §6.1). Spec 014 (H3):
 * el plazo de un encargo es relativo (`dias_entrega`) o fijo
 * (`fecha_entrega`), nunca los dos; cargar uno borra el otro.
 */
const variables = z
  .strictObject({
    dias_entrega: entero(3650),
    meses_garantia: entero(600),
    fecha_entrega: z.iso
      .date()
      .nullable()
      .describe('Spec 014: plazo fijo del encargo (AAAA-MM-DD), no pasado'),
  })
  .partial()
  .refine((v) => v.dias_entrega == null || v.fecha_entrega == null, {
    path: ['fecha_entrega'],
    message: 'el plazo es fijo o en días, no los dos',
  });

/** Edición del borrador; `actualizadoEn` es el control optimista (plan §4.5). */
export const edicionPresupuesto = z
  .strictObject({
    objeto: texto(300),
    direccion: texto(300),
    vigenciaDias: z.number().int().min(1).max(365),
    pctImprevistos: porcentaje,
    discriminaIva: z.boolean(),
    variables,
    /** Spec 014 (H2): proveedor activo del encargo; null lo quita. */
    proveedorId: z.uuid().nullable(),
    actualizadoEn: z.iso.datetime({ offset: true }),
  })
  .partial()
  .refine(
    (d) => Object.keys(d).some((k) => k !== 'actualizadoEn'),
    'no hay cambios',
  );

export const altaAmbiente = z.strictObject({
  id: idDelCliente,
  nombre: texto(100),
});

const valoresItem = {
  descripcion: texto(300),
  unidad: texto(20),
  cantidad,
  costoMo: monto,
  precioMo: monto,
  costoMat: monto,
  precioMat: monto,
  rendimiento: cantidad.nullable(),
  matACargoCliente: z.boolean(),
};

/** CA-6.1 (desde el catálogo) o CA-6.2 (libre, opcionalmente al catálogo). */
export const altaItem = z.union([
  z.strictObject({
    id: idDelCliente,
    itemCatalogoId: z.uuid(),
    cantidad,
    matACargoCliente: z.boolean().optional(),
  }),
  z
    .strictObject({ ...valoresItem, rubroId: z.uuid() })
    .partial({ rendimiento: true, matACargoCliente: true })
    .extend({
      id: idDelCliente,
      guardarEnCatalogo: z.boolean().optional(),
    }),
]);

export const edicionItem = z
  .strictObject({ ...valoresItem, rubroId: z.uuid() })
  .partial()
  .refine((d) => Object.keys(d).length > 0, 'no hay cambios');

/** CA-7.1. */
export const altaPartida = z.strictObject({
  id: idDelCliente,
  titulo: texto(300),
  vinietas: lista.default([]),
  incluye: lista.default([]),
  noIncluye: lista.default([]),
  costo: monto,
  precio: monto,
});

export const edicionPartida = z
  .strictObject({
    titulo: texto(300),
    vinietas: lista,
    incluye: lista,
    noIncluye: lista,
    costo: monto,
    precio: monto,
  })
  .partial()
  .refine((d) => Object.keys(d).length > 0, 'no hay cambios');

/** CA-6.4: orden completo de ambientes e ítems (y a qué ambiente va cada ítem). */
export const orden = z.strictObject({
  ambientes: z
    .array(
      z.strictObject({
        id: z.uuid(),
        items: z.array(z.uuid()).max(1000),
      }),
    )
    .max(200),
});

export const filtroPresupuestos = z.strictObject({
  clienteId: z.uuid().optional(),
  estado: z
    .enum([
      'BORRADOR',
      'ENVIADO',
      'VISTO',
      'ACEPTADO',
      'CAMBIOS_SOLICITADOS',
      'VENCIDO',
      'ANULADO',
    ])
    .optional(),
});

export type AltaPresupuesto = z.output<typeof altaPresupuesto>;
export type EdicionPresupuesto = z.output<typeof edicionPresupuesto>;
export type AltaAmbiente = z.output<typeof altaAmbiente>;
export type AltaItem = z.output<typeof altaItem>;
export type EdicionItem = z.output<typeof edicionItem>;
export type AltaPartida = z.output<typeof altaPartida>;
export type EdicionPartida = z.output<typeof edicionPartida>;
export type Orden = z.output<typeof orden>;
export type FiltroPresupuestos = z.output<typeof filtroPresupuestos>;
