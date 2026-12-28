// Spec 012 (plan §4, §14 para estados.md): las tres máquinas de la cuenta del
// cliente, con quién puede cada acción. Pura, como caja-chica/dominio/estados.ts.
import type {
  EstadoGastoCliente,
  EstadoMovimientoCuenta,
  EstadoSolicitudGasto,
} from '../../../generated/prisma/enums.js';

/** Rol en la cuenta (acceso.ts); SISTEMA es la imputación o la compra de la 009. */
export type RolGastosCliente = 'ARQ' | 'ADM' | 'CLI' | 'SISTEMA';

type Regla<E> = {
  desde: readonly E[];
  a: E;
  roles: readonly RolGastosCliente[];
};

export type Resultado<E> =
  | { ok: true; a: E }
  | { ok: false; error: 'TRANSICION_INVALIDA' | 'SIN_PERMISO' };

function aplicar<E>(
  r: Regla<E>,
  estado: E,
  rol: RolGastosCliente,
): Resultado<E> {
  if (!r.roles.includes(rol)) return { ok: false, error: 'SIN_PERMISO' };
  if (!r.desde.includes(estado))
    return { ok: false, error: 'TRANSICION_INVALIDA' };
  return { ok: true, a: r.a };
}

export const ACCIONES_SOLICITUD = {
  /** CA-4.2: el cliente o el contacto Completo. */
  APROBAR: { desde: ['POR_APROBAR'], a: 'APROBADA', roles: ['CLI'] },
  /** H3: con motivo; final. */
  RECHAZAR: { desde: ['POR_APROBAR'], a: 'RECHAZADA', roles: ['CLI'] },
  /** Al cargar el gasto (Arquitecta) o la compra de la 009; una sola vez. */
  USAR: { desde: ['APROBADA'], a: 'APROBADA', roles: ['ARQ', 'SISTEMA'] },
} as const satisfies Record<string, Regla<EstadoSolicitudGasto>>;
export type AccionSolicitud = keyof typeof ACCIONES_SOLICITUD;

export const FINALES_SOLICITUD: readonly EstadoSolicitudGasto[] = ['RECHAZADA'];

/** `usada`: la solicitud ya tiene gasto (UNIQUE `solicitud_id`). */
export function transicionSolicitud(
  estado: EstadoSolicitudGasto,
  accion: AccionSolicitud,
  rol: RolGastosCliente,
  { usada = false }: { usada?: boolean } = {},
): Resultado<EstadoSolicitudGasto> {
  const r = aplicar<EstadoSolicitudGasto>(
    ACCIONES_SOLICITUD[accion],
    estado,
    rol,
  );
  if (r.ok && accion === 'USAR' && usada)
    return { ok: false, error: 'TRANSICION_INVALIDA' };
  return r;
}

export const ACCIONES_GASTO = {
  /** CA-2.3: empieza a sumar. */
  ACEPTAR: { desde: ['PENDIENTE_ACEPTACION'], a: 'ACEPTADO', roles: ['CLI'] },
  /** CA-2.5: con motivo; final, no suma. */
  RECHAZAR: { desde: ['PENDIENTE_ACEPTACION'], a: 'RECHAZADO', roles: ['CLI'] },
  /** H5: la imputación, cuando los créditos lo cubren. */
  PAGAR: { desde: ['CARGADO', 'ACEPTADO'], a: 'PAGADO', roles: ['SISTEMA'] },
} as const satisfies Record<string, Regla<EstadoGastoCliente>>;
export type AccionGasto = keyof typeof ACCIONES_GASTO;

/** CA-2.5 y H5: un pagado no vuelve atrás. */
export const FINALES_GASTO: readonly EstadoGastoCliente[] = [
  'RECHAZADO',
  'PAGADO',
];

export const transicionGasto = (
  estado: EstadoGastoCliente,
  accion: AccionGasto,
  rol: RolGastosCliente,
) => aplicar<EstadoGastoCliente>(ACCIONES_GASTO[accion], estado, rol);

export const ACCIONES_MOVIMIENTO = {
  /** CA-4.3: con monto y fecha de acreditación; emite recibo REC. */
  VALIDAR: { desde: ['SUBIDO'], a: 'VALIDADO', roles: ['ADM'] },
  /** Con motivo. */
  RECHAZAR: { desde: ['SUBIDO'], a: 'RECHAZADO', roles: ['ADM'] },
} as const satisfies Record<string, Regla<EstadoMovimientoCuenta>>;
export type AccionMovimiento = keyof typeof ACCIONES_MOVIMIENTO;

export const FINALES_MOVIMIENTO: readonly EstadoMovimientoCuenta[] = [
  'VALIDADO',
  'RECHAZADO',
];

export const transicionMovimiento = (
  estado: EstadoMovimientoCuenta,
  accion: AccionMovimiento,
  rol: RolGastosCliente,
) => aplicar<EstadoMovimientoCuenta>(ACCIONES_MOVIMIENTO[accion], estado, rol);
