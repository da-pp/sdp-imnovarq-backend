import type { Prisma } from '../../../generated/prisma/client.js';
import type { EstadoProveedor } from '../../../generated/prisma/enums.js';

/** Token de inyección del puerto (plan 014 §6.6). */
export const PROVEEDORES = 'ProveedoresPort';

export type DatosProveedor = {
  nombre: string;
  cuit: string | null;
  estado: EstadoProveedor;
};

/**
 * Lo que proveedores cumple para presupuestos y encargos (plan 014 §6.6, H2,
 * H14): elegir un proveedor activo y mostrar los elegidos. El proveedor va
 * siempre con FOR SHARE y nunca bloquea presupuestos ni encargos.
 */
export interface ProveedoresPort {
  /** FOR SHARE; 404 si no existe, 422 PROVEEDOR_INACTIVO si está inactivo. */
  exigirActivo(
    tx: Prisma.TransactionClient,
    id: string,
  ): Promise<{ id: string; nombre: string }>;
  /** Nombre, CUIT y estado de cada id que exista (los demás no vienen). */
  nombres(ids: string[]): Promise<Map<string, DatosProveedor>>;
}
