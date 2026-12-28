// Spec 010, plan §4: máquinas de estado del cambio de CBU, la credencial y el
// ayudante, con quién puede cada acción (estados.md). Puro.
import type {
  EstadoCambioCbu,
  EstadoCredencial,
} from '../../../generated/prisma/enums.js';

/** SISTEMA: la baja de la cuenta o del ayudante y la reemisión (CA-7.2, H14). */
export type RolLegajos = 'ADM' | 'CONT' | 'SISTEMA';

export type EstadoAyudante = 'ACTIVO' | 'BAJA';

type Regla<E> = { desde: readonly E[]; a: E; roles: readonly RolLegajos[] };

export const ACCIONES_CAMBIO_CBU = {
  /** CA-4.2: aplica el cambio al legajo. */
  CONFIRMAR: { desde: ['PENDIENTE'], a: 'CONFIRMADO', roles: ['ADM'] },
  /** CA-4.2, con motivo. */
  RECHAZAR: { desde: ['PENDIENTE'], a: 'RECHAZADO', roles: ['ADM'] },
} as const satisfies Record<string, Regla<EstadoCambioCbu>>;
export type AccionCambioCbu = keyof typeof ACCIONES_CAMBIO_CBU;

export const ACCIONES_CREDENCIAL = {
  /** CA-7.2: Administración, o el sistema por baja o reemisión. Final. */
  REVOCAR: { desde: ['ACTIVA'], a: 'REVOCADA', roles: ['ADM', 'SISTEMA'] },
} as const satisfies Record<string, Regla<EstadoCredencial>>;
export type AccionCredencial = keyof typeof ACCIONES_CREDENCIAL;

export const ACCIONES_AYUDANTE = {
  EDITAR: { desde: ['ACTIVO'], a: 'ACTIVO', roles: ['ADM'] },
  /** Final; revoca su credencial en la misma transacción (CA-7.2). */
  DAR_DE_BAJA: { desde: ['ACTIVO'], a: 'BAJA', roles: ['ADM'] },
} as const satisfies Record<string, Regla<EstadoAyudante>>;
export type AccionAyudante = keyof typeof ACCIONES_AYUDANTE;

export type Resultado<E> =
  | { ok: true; a: E }
  | { ok: false; error: 'TRANSICION_INVALIDA' | 'SIN_PERMISO' };

function aplicar<E>(r: Regla<E>, estado: E, rol: RolLegajos): Resultado<E> {
  if (!r.roles.includes(rol)) return { ok: false, error: 'SIN_PERMISO' };
  if (!r.desde.includes(estado))
    return { ok: false, error: 'TRANSICION_INVALIDA' };
  return { ok: true, a: r.a };
}

export const estadoAyudante = (bajaEn: Date | null): EstadoAyudante =>
  bajaEn ? 'BAJA' : 'ACTIVO';

export const transicionCambioCbu = (
  accion: AccionCambioCbu,
  estado: EstadoCambioCbu,
  rol: RolLegajos,
) => aplicar<EstadoCambioCbu>(ACCIONES_CAMBIO_CBU[accion], estado, rol);

export const transicionCredencial = (
  accion: AccionCredencial,
  estado: EstadoCredencial,
  rol: RolLegajos,
) => aplicar<EstadoCredencial>(ACCIONES_CREDENCIAL[accion], estado, rol);

export const transicionAyudante = (
  accion: AccionAyudante,
  estado: EstadoAyudante,
  rol: RolLegajos,
) => aplicar<EstadoAyudante>(ACCIONES_AYUDANTE[accion], estado, rol);
