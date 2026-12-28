// Spec 015 (plan §4, §14 para estados.md): máquina de la incidencia, con quién
// puede cada acción. Pura, como encargos/dominio/estados.ts. Las condiciones de
// la obra van en reglas.ts y el rol de cada usuario sale de visibilidad.ts.
import type { EstadoIncidencia } from '../../../generated/prisma/enums.js';

/**
 * Rol de un usuario en una incidencia (visibilidad.ts). Un usuario puede tener
 * varios: la Arquitecta responsable es ARQ y RESP (H8); el contratista que
 * abrió y quedó a cargo es AUTOR y RESP.
 */
export type RolIncidencia = 'ARQ' | 'RESP' | 'AUTOR' | 'CLI';

type Regla = {
  desde: readonly EstadoIncidencia[];
  a: EstadoIncidencia;
  roles: readonly RolIncidencia[];
};

export type Resultado =
  | { ok: true; a: EstadoIncidencia }
  | { ok: false; error: 'TRANSICION_INVALIDA' | 'SIN_PERMISO' };

export const ACCIONES_INCIDENCIA = {
  /** CA-3.1 y H8: asignar, o reasignar dentro de EN_GESTION. */
  ASIGNAR: {
    desde: ['ABIERTA', 'EN_GESTION'],
    a: 'EN_GESTION',
    roles: ['ARQ'],
  },
  /** CA-3.2 y H8: solo el responsable, con foto y comentario. */
  RESOLVER: { desde: ['EN_GESTION'], a: 'RESUELTA', roles: ['RESP'] },
  /** CA-3.3. */
  CERRAR: { desde: ['RESUELTA'], a: 'CERRADA', roles: ['ARQ'] },
  /** CA-3.3 y H8: con motivo; conserva el responsable. */
  REABRIR: {
    desde: ['RESUELTA', 'CERRADA'],
    a: 'EN_GESTION',
    roles: ['ARQ'],
  },
} as const satisfies Record<string, Regla>;
export type AccionIncidencia = keyof typeof ACCIONES_INCIDENCIA;

/** Destino de la acción desde ese estado, o null si la máquina no la admite. */
export function siguiente(
  estado: EstadoIncidencia,
  accion: AccionIncidencia,
): EstadoIncidencia | null {
  const r: Regla = ACCIONES_INCIDENCIA[accion];
  return r.desde.includes(estado) ? r.a : null;
}

/** El rol va antes que el estado (403 antes que 409). */
export function transicionIncidencia(
  estado: EstadoIncidencia,
  accion: AccionIncidencia,
  roles: readonly RolIncidencia[],
): Resultado {
  const r: Regla = ACCIONES_INCIDENCIA[accion];
  if (!r.roles.some((x) => roles.includes(x)))
    return { ok: false, error: 'SIN_PERMISO' };
  const a = siguiente(estado, accion);
  return a ? { ok: true, a } : { ok: false, error: 'TRANSICION_INVALIDA' };
}

/** CA-1.5 y CA-6.2: criticidad, visibilidad y contactos solo los edita la Arquitecta, sin cambiar el estado. */
export const puedeEditar = (roles: readonly RolIncidencia[]) =>
  roles.includes('ARQ');
