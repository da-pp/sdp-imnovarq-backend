import type { Prisma } from '../../../generated/prisma/client.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';

// Spec 015 (plan §6.4): lo que incidencias necesita de otros módulos.

/** Lo implementa `AdicionalIncidenciaReal` en PresupuestosModule (T009). */
export const ADICIONAL_INCIDENCIA = 'AdicionalIncidenciaPort';

/**
 * CA-5.1 y H15: presupuesto adicional de tipo OBRA en BORRADOR, del cliente de
 * la obra y con `obraId`, dentro de la transacción de la incidencia. `id` lo
 * genera el cliente (Constitución VI).
 */
export interface AdicionalIncidenciaPort {
  crear(
    tx: Prisma.TransactionClient,
    d: {
      id: string;
      clienteId: string;
      obraId: string;
      objeto: string;
      direccion: string;
    },
    u: UsuarioActual,
  ): Promise<{ id: string; numero: string }>;
}
