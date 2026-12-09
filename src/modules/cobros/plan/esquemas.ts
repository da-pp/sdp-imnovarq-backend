import { z } from 'zod';
import { disparador } from '../../presupuestos/plan/esquemas.js';

const monto = z
  .string()
  .trim()
  .regex(/^\d{1,12}(\.\d{1,2})?$/, 'monto como texto, con hasta 2 decimales')
  .refine((m) => Number(m) > 0, 'el monto debe ser mayor a cero');

/** Una cuota del plan en curso: monto fijo (el total ya está fijado) y disparador. */
const cuota = z
  .strictObject({
    numero: z.number().int().min(1).max(60),
    monto,
    disparadorTipo: z.string(),
    disparadorValor: z.unknown().optional(),
  })
  .transform((c, ctx) => {
    const d = disparador.safeParse({
      disparadorTipo: c.disparadorTipo,
      disparadorValor: c.disparadorValor ?? undefined,
    });
    if (!d.success) {
      for (const i of d.error.issues) ctx.addIssue({ ...i, code: 'custom' });
      return z.NEVER;
    }
    return {
      numero: c.numero,
      monto: Number(c.monto).toFixed(2),
      disparadorTipo: d.data.disparadorTipo,
      disparadorValor: (d.data.disparadorValor ?? null) as Record<
        string,
        unknown
      > | null,
    };
  });

/** CA-7.1: el plan completo (también las cuotas pagadas, sin cambios). */
export const planEnCurso = z
  .strictObject({
    version: z
      .number()
      .int()
      .min(0)
      .describe('Versión del plan que se editó (bloqueo optimista)'),
    cuotas: z.array(cuota).min(1).max(60),
  })
  .refine(
    (p) => new Set(p.cuotas.map((c) => c.numero)).size === p.cuotas.length,
    { message: 'número de cuota repetido', path: ['cuotas'] },
  )
  .refine(
    (p) =>
      p.cuotas.every(
        (c) => (c.disparadorTipo === 'AL_ACEPTAR') === (c.numero === 1),
      ),
    {
      message: 'solo la cuota 1 (la seña) es al aceptar',
      path: ['cuotas'],
    },
  );
export type PlanEnCurso = z.output<typeof planEnCurso>;
