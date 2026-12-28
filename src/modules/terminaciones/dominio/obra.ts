// Spec 013 (H11): crear selecciones, elegir, pagar y agendar visitas con la
// obra Pendiente de inicio, En curso o Suspendida (los mismos de la 012).
// Marcar la compra, en cualquier estado salvo Cancelada. Validar y rechazar
// pagos no miran la obra.
import type { EstadoObra } from '../../../generated/prisma/enums.js';

export {
  ESTADOS_CON_MOVIMIENTO,
  admiteMovimiento,
} from '../../gastos-cliente/dominio/obra.js';

export const admiteCompra = (estado: EstadoObra) => estado !== 'CANCELADA';
