import { z } from 'zod';
import { idDelCliente } from '../../../common/idempotencia.js';
import { cuota } from '../../presupuestos/plan/esquemas.js';
import { cantidad } from '../esquemas.js';

const texto = (max: number) => z.string().trim().min(1).max(max);

/** CA-4.1: el texto admite las variables de plan §6.1. */
export const altaClausula = z.strictObject({
  id: idDelCliente,
  titulo: texto(200),
  texto: texto(5000),
  orden: z.number().int().min(0).max(10_000).default(0),
});
export const edicionClausula = z
  .strictObject({
    titulo: texto(200),
    texto: texto(5000),
    orden: z.number().int().min(0).max(10_000),
  })
  .partial()
  .refine((d) => Object.keys(d).length > 0, 'no hay cambios');

const camposPlantilla = {
  nombre: texto(200),
  tipo: z.enum(['OBRA', 'ENCARGO']),
  /** Obra: ambientes con ítems del catálogo y cantidades (CA-3.1). */
  ambientes: z
    .array(
      z.strictObject({
        nombre: texto(100),
        items: z
          .array(z.strictObject({ itemCatalogoId: z.uuid(), cantidad }))
          .max(500),
      }),
    )
    .max(100),
  clausulaIds: z.array(z.uuid()).max(100),
  /** Plan tipo: las mismas cuotas que el plan del presupuesto. */
  planTipo: z.array(cuota).max(60).nullable(),
};

export const altaPlantilla = z
  .strictObject(camposPlantilla)
  .partial({ planTipo: true })
  .extend({ id: idDelCliente })
  .refine((d) => d.tipo === 'OBRA' || d.ambientes.length === 0, {
    path: ['ambientes'],
    message: 'un encargo no lleva ambientes',
  });

export const edicionPlantilla = z
  .strictObject(camposPlantilla)
  .omit({ tipo: true })
  .partial()
  .refine((d) => Object.keys(d).length > 0, 'no hay cambios');

export const comoPlantilla = z.strictObject({ nombre: texto(200) });

export type AltaClausula = z.output<typeof altaClausula>;
export type EdicionClausula = z.output<typeof edicionClausula>;
export type AltaPlantilla = z.output<typeof altaPlantilla>;
export type EdicionPlantilla = z.output<typeof edicionPlantilla>;
export type ComoPlantilla = z.output<typeof comoPlantilla>;
