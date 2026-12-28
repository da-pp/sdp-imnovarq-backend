// Spec 013 (plan §4, §14 para estados.md): máquinas de la venta del catálogo y
// de su pago, con quién puede cada acción. Pura, como gastos-cliente/dominio/estados.ts.
import type {
  EstadoPagoVenta,
  EstadoVenta,
} from '../../../generated/prisma/enums.js';

/** Rol en el catálogo (acceso.ts); SISTEMA es la validación del pago o la reapertura. */
export type RolCatalogoEstudio = 'ARQ' | 'ADM' | 'CLI' | 'SISTEMA';

type Regla<E> = {
  desde: readonly E[];
  a: E;
  roles: readonly RolCatalogoEstudio[];
};

export type Resultado<E> =
  | { ok: true; a: E }
  | {
      ok: false;
      error: 'TRANSICION_INVALIDA' | 'SIN_PERMISO' | 'VENTA_CON_COBRO';
    };

function aplicar<E>(
  r: Regla<E>,
  estado: E,
  rol: RolCatalogoEstudio,
): Resultado<E> {
  if (!r.roles.includes(rol)) return { ok: false, error: 'SIN_PERMISO' };
  if (!r.desde.includes(estado))
    return { ok: false, error: 'TRANSICION_INVALIDA' };
  return { ok: true, a: r.a };
}

export const ACCIONES_VENTA = {
  /** CA-4.2: al validarse su pago (o con el pago manual). */
  COBRAR: { desde: ['POR_COBRAR'], a: 'COBRADA', roles: ['SISTEMA'] },
  /** H5: la Arquitecta, al reabrir la selección; con motivo. */
  ANULAR: { desde: ['POR_COBRAR'], a: 'ANULADA', roles: ['ARQ'] },
} as const satisfies Record<string, Regla<EstadoVenta>>;
export type AccionVenta = keyof typeof ACCIONES_VENTA;

export const FINALES_VENTA: readonly EstadoVenta[] = ['COBRADA', 'ANULADA'];

/**
 * `pagoVivo`: estado del pago SUBIDO o VALIDADO de la venta, si hay (H5, H7).
 * Anular una venta COBRADA o con pago vivo es VENTA_CON_COBRO (antes que
 * TRANSICION_INVALIDA), para quien puede anular.
 */
export function transicionVenta(
  estado: EstadoVenta,
  accion: AccionVenta,
  rol: RolCatalogoEstudio,
  { pagoVivo = null }: { pagoVivo?: EstadoPagoVenta | null } = {},
): Resultado<EstadoVenta> {
  const r = aplicar<EstadoVenta>(ACCIONES_VENTA[accion], estado, rol);
  if (r.ok === false && r.error === 'SIN_PERMISO') return r;
  if (accion === 'ANULAR' && (estado === 'COBRADA' || pagoVivo !== null))
    return { ok: false, error: 'VENTA_CON_COBRO' };
  return r;
}

export const ACCIONES_PAGO_VENTA = {
  /** Con fecha de acreditación; emite recibo REC. */
  VALIDAR: { desde: ['SUBIDO'], a: 'VALIDADO', roles: ['ADM'] },
  /** Con motivo; la venta sigue POR_COBRAR. */
  RECHAZAR: { desde: ['SUBIDO'], a: 'RECHAZADO', roles: ['ADM'] },
} as const satisfies Record<string, Regla<EstadoPagoVenta>>;
export type AccionPagoVenta = keyof typeof ACCIONES_PAGO_VENTA;

export const FINALES_PAGO_VENTA: readonly EstadoPagoVenta[] = [
  'VALIDADO',
  'RECHAZADO',
];

export const transicionPagoVenta = (
  estado: EstadoPagoVenta,
  accion: AccionPagoVenta,
  rol: RolCatalogoEstudio,
) => aplicar<EstadoPagoVenta>(ACCIONES_PAGO_VENTA[accion], estado, rol);
