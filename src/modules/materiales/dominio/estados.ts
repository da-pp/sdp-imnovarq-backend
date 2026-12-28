// Spec 009, plan §4: máquinas de estado del pedido de material y de la
// entrega, con quién puede cada acción (estados.md). Puro.
import type {
  EstadoEntrega,
  EstadoPedidoMaterial,
} from '../../../generated/prisma/enums.js';

/** CLI incluye al contacto con permiso Completo; SISTEMA, los consumidores. */
export type RolMateriales = 'ARQ' | 'CONT' | 'CLI' | 'SISTEMA';

type Regla<E> = { desde: readonly E[]; a: E; roles: readonly RolMateriales[] };

export const ACCIONES_PEDIDO = {
  /** CA-2.2 (regla 3: solo la Arquitecta). */
  APROBAR: { desde: ['PEDIDO'], a: 'APROBADO', roles: ['ARQ'] },
  /** CA-2.2, con motivo. */
  RECHAZAR: { desde: ['PEDIDO'], a: 'RECHAZADO', roles: ['ARQ'] },
  /** CA-3.1: al registrar la compra. */
  COMPRAR: { desde: ['APROBADO'], a: 'COMPRADO', roles: ['ARQ'] },
  /** CA-4.2: llega en una entrega recibida (quien recibe o la Arquitecta). */
  ENTREGAR: {
    desde: ['COMPRADO'],
    a: 'ENTREGADO',
    roles: ['ARQ', 'CONT', 'CLI'],
  },
  /** H10: la obra se cancela; lo que no se compró queda rechazado. */
  CANCELAR_OBRA: {
    desde: ['PEDIDO', 'APROBADO'],
    a: 'RECHAZADO',
    roles: ['SISTEMA'],
  },
} as const satisfies Record<string, Regla<EstadoPedidoMaterial>>;
export type AccionPedido = keyof typeof ACCIONES_PEDIDO;

export const ACCIONES_ENTREGA = {
  /** CA-4.1, con foto. */
  RECIBIR: {
    desde: ['EN_TRANSITO'],
    a: 'RECIBIDO',
    roles: ['ARQ', 'CONT', 'CLI'],
  },
  /** CA-4.3: genera la reposición. */
  RECIBIR_CON_FALTANTES: {
    desde: ['EN_TRANSITO'],
    a: 'CON_FALTANTES',
    roles: ['ARQ', 'CONT', 'CLI'],
  },
  /** H5: con motivo; el cliente solo en sus compras directas (lo valida el servicio). */
  CANCELAR: { desde: ['EN_TRANSITO'], a: 'CANCELADA', roles: ['ARQ', 'CLI'] },
  /** CA-5.1, CA-6.3: cambia fecha o franja; el estado no cambia. */
  REPROGRAMAR: {
    desde: ['EN_TRANSITO'],
    a: 'EN_TRANSITO',
    roles: ['ARQ', 'CLI'],
  },
} as const satisfies Record<string, Regla<EstadoEntrega>>;
export type AccionEntrega = keyof typeof ACCIONES_ENTREGA;

export type Resultado<E> =
  | { ok: true; a: E }
  | { ok: false; error: 'TRANSICION_INVALIDA' | 'SIN_PERMISO' };

function aplicar<E>(r: Regla<E>, estado: E, rol: RolMateriales): Resultado<E> {
  if (!r.roles.includes(rol)) return { ok: false, error: 'SIN_PERMISO' };
  if (!r.desde.includes(estado))
    return { ok: false, error: 'TRANSICION_INVALIDA' };
  return { ok: true, a: r.a };
}

export const transicionPedido = (
  accion: AccionPedido,
  estado: EstadoPedidoMaterial,
  rol: RolMateriales,
) => aplicar<EstadoPedidoMaterial>(ACCIONES_PEDIDO[accion], estado, rol);

export const transicionEntrega = (
  accion: AccionEntrega,
  estado: EstadoEntrega,
  rol: RolMateriales,
) => aplicar<EstadoEntrega>(ACCIONES_ENTREGA[accion], estado, rol);
