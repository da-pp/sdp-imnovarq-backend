// Spec 014 (plan §4, CA-6.1): la lista de proveedores es de la Arquitecta y
// Administración; la matriz ya corta al resto con 403 y esto lo confirma.
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';

/** Solo ARQUITECTA o ADMINISTRACION. */
export function exigirEstudio(u: UsuarioActual) {
  if (u.perfil !== 'ARQUITECTA' && u.perfil !== 'ADMINISTRACION')
    throw new ErrorNegocio('SIN_PERMISO');
}
