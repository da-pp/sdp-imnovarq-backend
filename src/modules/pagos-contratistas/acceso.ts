// Spec 010, grupo C: quién lee y escribe pagos y anticipos (plan §6.5).
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { RelojPort } from '../../common/puertos.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { esUuid } from '../legajos/acceso.js';
import { hoyDe } from '../legajos/vistas.js';

export { esUuid, exigirAdministracion } from '../legajos/acceso.js';

export type Tx = Prisma.TransactionClient;

/** Quién lee un pago: Administración (con la cuenta de destino) o la Arquitecta (sin ella). */
export type MiradaPago = 'ADM' | 'ARQ';

/** Lectura de pagos y anticipos: Administración y la Arquitecta (403 el resto). */
export function miradaDeLectura(u: UsuarioActual): MiradaPago {
  if (u.perfil === 'ADMINISTRACION') return 'ADM';
  if (u.perfil === 'ARQUITECTA') return 'ARQ';
  throw new ErrorNegocio('SIN_PERMISO');
}

/**
 * Comprobantes: Administración, la Arquitecta y el titular. Lo de otro
 * contratista responde 404 (Constitución II).
 */
export function exigirVerComprobante(u: UsuarioActual, contratistaId: string) {
  if (u.perfil === 'ADMINISTRACION' || u.perfil === 'ARQUITECTA') return;
  if (u.perfil === 'CONTRATISTA' && u.id === contratistaId) return;
  throw new ErrorNegocio('NO_ENCONTRADO');
}

/** Cuenta de contratista (de baja también, CA-8.5); si no, 404. */
export async function exigirContratista(tx: Tx, id: string) {
  const c = esUuid(id)
    ? await tx.usuario.findFirst({
        where: { id, perfil: 'CONTRATISTA' },
        select: { id: true, nombre: true, apellido: true, estado: true },
      })
    : null;
  if (!c) throw new ErrorNegocio('NO_ENCONTRADO');
  return c;
}

/** Pagos y anticipos se registran con fecha de hoy o anterior. */
export function exigirFechaPasada(fecha: string, reloj: RelojPort) {
  if (fecha > hoyDe(reloj))
    throw new ErrorNegocio('VALIDACION', 'fecha: no puede ser futura');
}
