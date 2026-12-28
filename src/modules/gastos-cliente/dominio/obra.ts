// Spec 012 (H11): estados de la obra en los que se configura, solicita, carga,
// decide y paga. Validar y rechazar comprobantes no miran la obra; devolver
// admite también Finalizada (H8: con la obra cancelada devuelve la 005).
import type { EstadoObra } from '../../../generated/prisma/enums.js';

export const ESTADOS_CON_MOVIMIENTO = [
  'PENDIENTE_DE_INICIO',
  'EN_CURSO',
  'SUSPENDIDA',
] as const satisfies readonly EstadoObra[];

const ESTADOS_CON_DEVOLUCION: readonly EstadoObra[] = [
  ...ESTADOS_CON_MOVIMIENTO,
  'FINALIZADA',
];

export const admiteMovimiento = (estado: EstadoObra) =>
  (ESTADOS_CON_MOVIMIENTO as readonly string[]).includes(estado);

export const admiteDevolucion = (estado: EstadoObra) =>
  ESTADOS_CON_DEVOLUCION.includes(estado);
