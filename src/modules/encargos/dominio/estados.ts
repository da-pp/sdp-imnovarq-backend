// Spec 014 (plan §4, §14 para estados.md): máquinas del encargo y del pago al
// proveedor, con quién puede cada acción. Pura, como catalogo-estudio/dominio/estados.ts.
// Las condiciones de la obra van en obra.ts.
import type {
  EstadoEncargo,
  EstadoPagoProveedor,
} from '../../../generated/prisma/enums.js';

/** Rol en el encargo (acceso.ts). */
export type RolEncargo = 'ARQ' | 'ADM' | 'DIS' | 'CLI' | 'CONT';

type Regla<E> = { desde: readonly E[]; a: E; roles: readonly RolEncargo[] };

export type Resultado<E> =
  | { ok: true; a: E }
  | { ok: false; error: 'TRANSICION_INVALIDA' | 'SIN_PERMISO' };

/** El rol va antes que el estado. */
function aplicar<E>(r: Regla<E>, estado: E, rol: RolEncargo): Resultado<E> {
  if (!r.roles.includes(rol)) return { ok: false, error: 'SIN_PERMISO' };
  if (!r.desde.includes(estado))
    return { ok: false, error: 'TRANSICION_INVALIDA' };
  return { ok: true, a: r.a };
}

export const ACCIONES_ENCARGO = {
  /** H6: con fecha ≤ hoy; la obra no CANCELADA. */
  RECIBIR: {
    desde: ['EN_FABRICACION'],
    a: 'ENTREGADO',
    roles: ['ARQ', 'ADM'],
  },
  /** CA-3.4, H6: con motivo; queda EN_FABRICACION. También la primera programación. */
  REPROGRAMAR: {
    desde: ['EN_FABRICACION'],
    a: 'EN_FABRICACION',
    roles: ['ARQ', 'ADM'],
  },
} as const satisfies Record<string, Regla<EstadoEncargo>>;
export type AccionEncargo = keyof typeof ACCIONES_ENCARGO;

/** H7: no hay cancelado. */
export const FINALES_ENCARGO: readonly EstadoEncargo[] = ['ENTREGADO'];

export const transicionEncargo = (
  estado: EstadoEncargo,
  accion: AccionEncargo,
  rol: RolEncargo,
) => aplicar<EstadoEncargo>(ACCIONES_ENCARGO[accion], estado, rol);

export const ACCIONES_PAGO_PROVEEDOR = {
  /** H9: solo Administración, con motivo; deja de sumar. */
  ANULAR: { desde: ['REGISTRADO'], a: 'ANULADO', roles: ['ADM'] },
} as const satisfies Record<string, Regla<EstadoPagoProveedor>>;
export type AccionPagoProveedor = keyof typeof ACCIONES_PAGO_PROVEEDOR;

export const FINALES_PAGO_PROVEEDOR: readonly EstadoPagoProveedor[] = [
  'ANULADO',
];

export const transicionPagoProveedor = (
  estado: EstadoPagoProveedor,
  accion: AccionPagoProveedor,
  rol: RolEncargo,
) => aplicar<EstadoPagoProveedor>(ACCIONES_PAGO_PROVEEDOR[accion], estado, rol);
