// Spec 008, plan §6.1: máquinas de estado de la versión, la observación y el
// ambiente de diseño, con quién puede cada acción. Puro.
import type {
  EstadoAmbienteDiseno,
  EstadoObservacion,
  EstadoVersionDiseno,
} from '../../../generated/prisma/enums.js';

/** Rol en el diseño: el cliente incluye al contacto con permiso Completo. */
export type RolDiseno = 'ARQ' | 'DIS' | 'CLI';

type Regla<E> = { desde: readonly E[]; a: E; roles: readonly RolDiseno[] };

export const ACCIONES_VERSION = {
  /** CA-1.3: la v1 de un ambiente espera a la Arquitecta. */
  PUBLICAR_V1: { desde: ['BORRADOR'], a: 'POR_LIBERAR', roles: ['DIS'] },
  /** CA-1.3: de la v2 en adelante, directo al cliente. */
  PUBLICAR: { desde: ['BORRADOR'], a: 'PUBLICADA', roles: ['DIS'] },
  /** CA-2.3. */
  LIBERAR: { desde: ['POR_LIBERAR'], a: 'PUBLICADA', roles: ['ARQ'] },
  /** CA-2.1: vuelve al Diseñador con comentario; sigue siendo v1. */
  DEVOLVER: { desde: ['POR_LIBERAR'], a: 'BORRADOR', roles: ['ARQ'] },
  /** CA-6.2. */
  APROBAR: { desde: ['PUBLICADA'], a: 'APROBADA', roles: ['CLI'] },
  /** Sale otra versión del ambiente (sistema, al publicar). */
  REEMPLAZAR: { desde: ['PUBLICADA'], a: 'REEMPLAZADA', roles: ['DIS', 'ARQ'] },
} as const satisfies Record<string, Regla<EstadoVersionDiseno>>;
export type AccionVersion = keyof typeof ACCIONES_VERSION;

export const ACCIONES_OBSERVACION = {
  REVISAR: { desde: ['PENDIENTE'], a: 'EN_REVISION', roles: ['DIS'] },
  CORREGIR: {
    desde: ['PENDIENTE', 'EN_REVISION'],
    a: 'CORREGIDO',
    roles: ['DIS'],
  },
  /** CA-4.3: el cliente (la Arquitecta en un marcador interno). */
  APROBAR: { desde: ['CORREGIDO'], a: 'APROBADO', roles: ['CLI'] },
  /** CA-4.3: vuelve a pendiente, con comentario. */
  DEVOLVER: { desde: ['CORREGIDO'], a: 'PENDIENTE', roles: ['CLI'] },
} as const satisfies Record<string, Regla<EstadoObservacion>>;
export type AccionObservacion = keyof typeof ACCIONES_OBSERVACION;

export const ACCIONES_AMBIENTE = {
  APROBAR: { desde: ['ABIERTO'], a: 'APROBADO', roles: ['CLI'] },
  /** RF-8: por adicional. */
  REABRIR: { desde: ['APROBADO', 'EXCLUIDO'], a: 'ABIERTO', roles: ['ARQ'] },
  /** H1: "Sin diseño", solo sin versiones. */
  EXCLUIR: { desde: ['ABIERTO'], a: 'EXCLUIDO', roles: ['ARQ'] },
  INCLUIR: { desde: ['EXCLUIDO'], a: 'ABIERTO', roles: ['ARQ'] },
} as const satisfies Record<string, Regla<EstadoAmbienteDiseno>>;
export type AccionAmbiente = keyof typeof ACCIONES_AMBIENTE;

export type Resultado<E> =
  | { ok: true; a: E }
  | { ok: false; error: 'TRANSICION_INVALIDA' | 'SIN_PERMISO' };

function aplicar<E>(r: Regla<E>, estado: E, rol: RolDiseno): Resultado<E> {
  if (!r.roles.includes(rol)) return { ok: false, error: 'SIN_PERMISO' };
  if (!r.desde.includes(estado))
    return { ok: false, error: 'TRANSICION_INVALIDA' };
  return { ok: true, a: r.a };
}

export const transicionVersion = (
  accion: AccionVersion,
  estado: EstadoVersionDiseno,
  rol: RolDiseno,
) => aplicar<EstadoVersionDiseno>(ACCIONES_VERSION[accion], estado, rol);

/**
 * Observación: en un marcador interno (de la Arquitecta), lo que hace el
 * cliente lo hace la Arquitecta (plan §6.1).
 */
export function transicionObservacion(
  accion: AccionObservacion,
  estado: EstadoObservacion,
  rol: RolDiseno,
  interno: boolean,
): Resultado<EstadoObservacion> {
  const r = ACCIONES_OBSERVACION[accion];
  const roles: readonly RolDiseno[] =
    interno && (r.roles as readonly RolDiseno[]).includes('CLI')
      ? ['ARQ']
      : r.roles;
  return aplicar<EstadoObservacion>({ ...r, roles }, estado, rol);
}

export const transicionAmbiente = (
  accion: AccionAmbiente,
  estado: EstadoAmbienteDiseno,
  rol: RolDiseno,
) => aplicar<EstadoAmbienteDiseno>(ACCIONES_AMBIENTE[accion], estado, rol);

/** Lo que el cliente ve de una versión (Const. II): solo lo que alguna vez le llegó. */
export const visibleParaCliente = (v: { publicadaEn: Date | null }) =>
  v.publicadaEn !== null;
