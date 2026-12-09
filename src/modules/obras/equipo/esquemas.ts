import { z } from 'zod';

/** PATCH /obras/{id}: nombre (CA-1.1) y diseñador (CA-3.1; null = sin diseño). */
export const edicionObra = z
  .strictObject({
    nombre: z.string().trim().min(1).max(120),
    disenadorId: z.uuid().nullable(),
  })
  .partial();

export type EdicionObra = z.infer<typeof edicionObra>;
