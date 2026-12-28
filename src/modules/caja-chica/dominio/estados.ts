// Spec 011 (plan §4, estados.md): máquina del gasto de caja chica, con quién
// puede cada acción. Puro, como materiales/dominio/estados.ts.
import type { EstadoGasto } from './saldo.js';

/** Rol en el fondo (acceso.ts); la Arquitecta o Administración responsables valen como su perfil. */
export type RolCajaChica = 'ARQ' | 'ADM' | 'RESPONSABLE';

type Regla = {
  desde: readonly EstadoGasto[];
  a: EstadoGasto;
  roles: readonly RolCajaChica[];
};

export const ACCIONES_GASTO = {
  /** CA-3.1: solo la Arquitecta. */
  APROBAR: { desde: ['CARGADO'], a: 'APROBADO', roles: ['ARQ'] },
  /** CA-3.1, CA-3.2: con motivo; no se reenvía. */
  RECHAZAR: { desde: ['CARGADO'], a: 'RECHAZADO', roles: ['ARQ'] },
  /** CA-4.1: solo lo aprobado, con recibo por construcción (regla 1). */
  REINTEGRAR: { desde: ['APROBADO'], a: 'REINTEGRADO', roles: ['ADM'] },
} as const satisfies Record<string, Regla>;
export type AccionGasto = keyof typeof ACCIONES_GASTO;

/** CA-3.2: no admiten ninguna acción. */
export const ESTADOS_FINALES: readonly EstadoGasto[] = [
  'RECHAZADO',
  'REINTEGRADO',
];

export type Resultado =
  | { ok: true; a: EstadoGasto }
  | { ok: false; error: 'TRANSICION_INVALIDA' | 'SIN_PERMISO' };

export function transicion(
  estado: EstadoGasto,
  accion: AccionGasto,
  rol: RolCajaChica,
): Resultado {
  const r: Regla = ACCIONES_GASTO[accion];
  if (!r.roles.includes(rol)) return { ok: false, error: 'SIN_PERMISO' };
  if (!r.desde.includes(estado))
    return { ok: false, error: 'TRANSICION_INVALIDA' };
  return { ok: true, a: r.a };
}
