import { z } from 'zod';

/** CA-15.1, CA-15.2: términos obligatorios; en un encargo, las partidas tildadas. */
export const aceptacion = z.strictObject({
  aceptaTerminos: z.boolean(),
  partidas: z.array(z.uuid()).max(200).optional(),
});

/** CA-16.1: el comentario es obligatorio. */
export const pedidoCambios = z.strictObject({
  comentario: z.string().trim().min(1).max(5000),
});

export type Aceptacion = z.output<typeof aceptacion>;
export type PedidoCambios = z.output<typeof pedidoCambios>;
