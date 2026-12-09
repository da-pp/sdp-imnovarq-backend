import { z } from 'zod';
import { monto, porcentaje } from '../../catalogo/esquemas.js';

const texto = z.string().trim().min(1).max(200);

/** Valor de cada disparador (CA-10.1). */
export const disparador = z.discriminatedUnion('disparadorTipo', [
  z.strictObject({
    disparadorTipo: z.literal('AL_ACEPTAR'),
    disparadorValor: z.null().optional(),
  }),
  z.strictObject({
    disparadorTipo: z.literal('FECHA'),
    disparadorValor: z.strictObject({ fecha: z.iso.date() }),
  }),
  z.strictObject({
    disparadorTipo: z.literal('HITO_CRONOGRAMA'),
    disparadorValor: z.strictObject({ hito: texto }),
  }),
  z.strictObject({
    disparadorTipo: z.literal('HITO_EVENTO'),
    disparadorValor: z.strictObject({ hito: texto }),
  }),
  z.strictObject({
    disparadorTipo: z.literal('RELATIVO'),
    disparadorValor: z.strictObject({
      dias: z.number().int().min(1).max(3650),
      desde: texto.optional(),
    }),
  }),
]);

/** Una cuota: monto fijo o porcentaje del total, nunca los dos. */
export const cuota = z
  .strictObject({
    numero: z.number().int().min(1).max(60),
    monto: monto.optional(),
    porcentaje: porcentaje.optional(),
    disparadorTipo: z.string(),
    disparadorValor: z.unknown().optional(),
  })
  .refine((c) => (c.monto == null) !== (c.porcentaje == null), {
    message: 'cada cuota lleva monto o porcentaje, no los dos',
  })
  .transform((c, ctx) => {
    const d = disparador.safeParse({
      disparadorTipo: c.disparadorTipo,
      disparadorValor: c.disparadorValor,
    });
    if (!d.success) {
      for (const i of d.error.issues) ctx.addIssue({ ...i, code: 'custom' });
      return z.NEVER;
    }
    return {
      numero: c.numero,
      monto: c.monto,
      porcentaje: c.porcentaje,
      ...d.data,
    };
  });

export const plan = z.strictObject({
  cuotas: z.array(cuota).min(1).max(60),
});

export const confirmacion = z.strictObject({
  cuotas: z.array(cuota).min(1).max(60).optional(),
});

export type Cuota = z.output<typeof cuota>;
export type Plan = z.output<typeof plan>;
export type Confirmacion = z.output<typeof confirmacion>;
