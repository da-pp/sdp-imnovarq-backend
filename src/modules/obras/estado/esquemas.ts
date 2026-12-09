import { z } from 'zod';

const version = z.number().int().min(0);
const motivo = z.string().trim().min(1).max(1000);

/** CA-6.1: motivo obligatorio y si el cliente lo ve. */
export const suspension = z.strictObject({
  version,
  motivo,
  visibleCliente: z.boolean(),
});
export type Suspension = z.infer<typeof suspension>;

/** CA-6.3: reanudar también lleva motivo. */
export const reanudacion = z.strictObject({ version, motivo });
export type Reanudacion = z.infer<typeof reanudacion>;
