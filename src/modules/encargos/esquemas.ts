// Spec 014: cuerpos de encargos (plan §6.5).
import { z } from 'zod';

const version = z.number().int().min(0);

/** PATCH /encargos/:id/proveedor (H2). */
export const cambioProveedor = z.strictObject({
  version,
  proveedorId: z.uuid(),
});
export type CambioProveedor = z.output<typeof cambioProveedor>;
