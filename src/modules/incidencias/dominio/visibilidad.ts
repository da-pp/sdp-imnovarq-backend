// Spec 015 (RF-6, plan §4 y §6.6): quién ve qué incidencia y con qué
// proyección. Puro: el alcance de la obra (AccesoObras) va antes, en acceso.ts.
import type { Perfil } from '../../../generated/prisma/enums.js';
import type { RolIncidencia } from './estados.js';

type Usuario = { id: string; perfil: Perfil };
type Incidencia = {
  abiertaPor: string;
  responsableId: string | null;
  deCliente: boolean;
  visibleCliente: boolean;
};

/**
 * Roles del usuario en la incidencia; vacío = no la ve (404).
 * - Arquitecta: todas (ARQ), más RESP o AUTOR si corresponde.
 * - Contratista: las que abrió (AUTOR) o tiene asignadas (RESP) (CA-6.4).
 * - Administración: solo las asignadas (CA-6.4; no abre, H2).
 * - Cliente y contacto: los reclamos de su lado y las visibles (CA-6.1 a CA-6.3, H10).
 * - Diseñador y Sis: ninguna.
 */
export function rolesEnIncidencia(
  u: Usuario,
  inc: Incidencia,
): RolIncidencia[] {
  switch (u.perfil) {
    case 'ARQUITECTA':
    case 'CONTRATISTA':
    case 'ADMINISTRACION': {
      const roles: RolIncidencia[] = [];
      if (u.perfil === 'ARQUITECTA') roles.push('ARQ');
      if (inc.responsableId === u.id) roles.push('RESP');
      if (u.perfil !== 'ADMINISTRACION' && inc.abiertaPor === u.id)
        roles.push('AUTOR');
      return roles;
    }
    case 'CLIENTE':
    case 'CONTACTO':
      return inc.deCliente || inc.visibleCliente ? ['CLI'] : [];
    default:
      return [];
  }
}

export const puedeVer = (u: Usuario, inc: Incidencia) =>
  rolesEnIncidencia(u, inc).length > 0;

/** Proyección (§6.6): completa para la Arquitecta, interna para RESP y AUTOR, reducida para el cliente (CA-6.5). */
export function vistaPara(
  roles: readonly RolIncidencia[],
): 'ARQ' | 'INTERNA' | 'CLIENTE' | null {
  if (roles.includes('ARQ')) return 'ARQ';
  if (roles.includes('RESP') || roles.includes('AUTOR')) return 'INTERNA';
  if (roles.includes('CLI')) return 'CLIENTE';
  return null;
}

export type AlcanceLista =
  | { tipo: 'TODAS' }
  | { tipo: 'RESPONSABLE'; usuarioId: string }
  | { tipo: 'AUTOR_O_RESPONSABLE'; usuarioId: string }
  | { tipo: 'CLIENTE' };

/** Filtro de las listas por perfil (plan §4 `filtroLista`), dentro de las obras de su alcance; null = 403. */
export function alcanceLista(u: Usuario): AlcanceLista | null {
  switch (u.perfil) {
    case 'ARQUITECTA':
      return { tipo: 'TODAS' };
    case 'ADMINISTRACION':
      return { tipo: 'RESPONSABLE', usuarioId: u.id };
    case 'CONTRATISTA':
      return { tipo: 'AUTOR_O_RESPONSABLE', usuarioId: u.id };
    case 'CLIENTE':
    case 'CONTACTO':
      return { tipo: 'CLIENTE' };
    default:
      return null;
  }
}
