import { z } from 'zod';
import { idDelCliente } from '../../../common/idempotencia.js';

const texto = (max: number) => z.string().trim().min(1).max(max);

const campos = {
  ambiente: texto(100),
  concepto: texto(150),
  medidas: texto(200).nullable().optional(),
  modelo: texto(200).nullable().optional(),
  fechaLimite: z.iso.date().nullable().optional(),
};

/** CA-4.1: la Arquitecta agrega un ítem. */
export const altaItem = z.strictObject({ id: idDelCliente, ...campos });
export type AltaItem = z.infer<typeof altaItem>;

/** CA-4.1: la Arquitecta edita un ítem. */
export const edicionItem = z.strictObject(campos).partial();
export type EdicionItem = z.infer<typeof edicionItem>;

/** CA-4.2: el cliente completa medidas y modelo (al menos uno); la foto va aparte. */
export const completado = z
  .strictObject({
    medidas: texto(200).optional(),
    modelo: texto(200).optional(),
  })
  .refine((c) => c.medidas || c.modelo, {
    path: ['medidas'],
    message: 'Indicá las medidas o el modelo',
  });
export type Completado = z.infer<typeof completado>;
