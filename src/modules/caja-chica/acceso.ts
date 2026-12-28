// Spec 011 (plan §4, §6.7): quién lee y escribe la caja chica. Arquitecta y
// Administración ven todos los fondos; el responsable, el suyo. Fuera de
// alcance es 404 (Constitución II); la matriz ya corta a Cliente, contacto,
// Contratista y Sis con 403.
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { RelojPort } from '../../common/puertos.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { esUuid } from '../legajos/acceso.js';
import { hoyDe } from '../legajos/vistas.js';
import type { RolCajaChica } from './dominio/estados.js';

export { esUuid };

export type Tx = Prisma.TransactionClient;

type FondoConResponsable = { responsableId: string };

/** Perfiles que pueden ser responsables de un fondo (regla 6). */
export const PERFILES_RESPONSABLE = [
  'ARQUITECTA',
  'ADMINISTRACION',
  'DISENADOR',
] as const;

export const esResponsable = (u: UsuarioActual, f: FondoConResponsable) =>
  u.id === f.responsableId;

/**
 * Rol de `u` en el fondo. La Arquitecta o Administración responsables valen
 * como su perfil (para aprobar o reintegrar) y además cargan (H1).
 */
export function rolEn(
  u: UsuarioActual,
  f: FondoConResponsable,
): RolCajaChica | null {
  if (u.perfil === 'ARQUITECTA') return 'ARQ';
  if (u.perfil === 'ADMINISTRACION') return 'ADM';
  return esResponsable(u, f) ? 'RESPONSABLE' : null;
}

/** Arquitecta y Administración ven todo (la matriz ya filtró al resto). */
export const veTodo = (u: UsuarioActual) =>
  u.perfil === 'ARQUITECTA' || u.perfil === 'ADMINISTRACION';

/** Lectura del fondo: Arquitecta, Administración o el responsable; si no, 404. */
export function exigirLectura(u: UsuarioActual, f: FondoConResponsable) {
  if (!rolEn(u, f)) throw new ErrorNegocio('NO_ENCONTRADO');
}

/**
 * Cargar gastos y subir recibos (H1): solo el responsable. La Arquitecta o
 * Administración que no lo son reciben 403; el resto, 404.
 */
export function exigirResponsable(u: UsuarioActual, f: FondoConResponsable) {
  if (esResponsable(u, f)) return;
  if (veTodo(u)) throw new ErrorNegocio('SIN_PERMISO');
  throw new ErrorNegocio('NO_ENCONTRADO');
}

export function exigirAdministracion(u: UsuarioActual) {
  if (u.perfil !== 'ADMINISTRACION') throw new ErrorNegocio('SIN_PERMISO');
}

export function exigirArquitecta(u: UsuarioActual) {
  if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
}

/** Regla 6: Arquitecta, Administración o Diseñador con cuenta activa; si no, 422. */
export async function responsableValido(tx: Tx, usuarioId: string) {
  const r = esUuid(usuarioId)
    ? await tx.usuario.findFirst({
        where: {
          id: usuarioId,
          estado: 'ACTIVA',
          perfil: { in: [...PERFILES_RESPONSABLE] },
        },
        select: { id: true },
      })
    : null;
  if (!r) throw new ErrorNegocio('RESPONSABLE_INVALIDO');
}

/** Fondos, ampliaciones, gastos y reintegros van con fecha de hoy o anterior (H7). */
export function exigirFechaPasada(fecha: string, reloj: RelojPort) {
  if (fecha > hoyDe(reloj))
    throw new ErrorNegocio('VALIDACION', 'fecha: no puede ser futura');
}
