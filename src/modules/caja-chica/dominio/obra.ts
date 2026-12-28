// Spec 011 (CA-1.4, CA-2.4, H13): estados de la obra en los que se asigna,
// amplía y carga. Aprobar, rechazar y reintegrar no miran la obra (CA-3.3).
import type { EstadoObra } from '../../../generated/prisma/enums.js';

export const ESTADOS_CON_CARGA = [
  'PENDIENTE_DE_INICIO',
  'EN_CURSO',
  'SUSPENDIDA',
] as const satisfies readonly EstadoObra[];

export const admiteCarga = (estado: EstadoObra) =>
  (ESTADOS_CON_CARGA as readonly string[]).includes(estado);
