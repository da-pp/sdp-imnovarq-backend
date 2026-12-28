// Spec 011 (plan §4, §10): bloqueos en orden fijo para que el saldo y la
// advertencia sean exactos con operaciones simultáneas: obra `FOR SHARE`,
// después el fondo `FOR UPDATE`, después los gastos por id.
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { EstadoObra } from '../../generated/prisma/enums.js';
import type { Tx } from './acceso.js';
import { admiteCarga } from './dominio/obra.js';
import type { Resultado } from './dominio/estados.js';

export function exigir(r: Resultado, que: string) {
  if (r.ok) return r.a;
  throw new ErrorNegocio(
    r.error,
    r.error === 'SIN_PERMISO' ? undefined : `No se puede ${que} en este estado`,
  );
}

/**
 * Lee el estado de la obra con `FOR SHARE`: una cancelación simultánea espera
 * al commit y el estado leído sigue valiendo hasta entonces.
 */
export async function bloquearObraCompartida(tx: Tx, obraId: string) {
  const [o] = await tx.$queryRaw<{ estado: EstadoObra }[]>`
    SELECT estado FROM obras WHERE id = ${obraId}::uuid FOR SHARE`;
  if (!o) throw new ErrorNegocio('NO_ENCONTRADO');
  return o;
}

/** CA-1.4, CA-2.4, H13: asignar, ampliar y cargar solo con la obra abierta. */
export function exigirObraConCarga(o: { estado: EstadoObra }) {
  if (!admiteCarga(o.estado))
    throw new ErrorNegocio(
      'TRANSICION_INVALIDA',
      'La obra no admite movimientos de caja chica en este estado',
    );
}

export async function bloquearFondo(tx: Tx, id: string, version?: number) {
  await tx.$executeRaw`SELECT 1 FROM fondos_caja_chica WHERE id = ${id}::uuid FOR UPDATE`;
  const f = await tx.fondoCajaChica.findUnique({ where: { id } });
  if (!f) throw new ErrorNegocio('NO_ENCONTRADO');
  if (version !== undefined && f.version !== version)
    throw new ErrorNegocio('FONDO_MODIFICADO');
  return f;
}

export async function bloquearGasto(tx: Tx, id: string, version?: number) {
  await tx.$executeRaw`SELECT 1 FROM gastos_caja_chica WHERE id = ${id}::uuid FOR UPDATE`;
  const g = await tx.gastoCajaChica.findUnique({ where: { id } });
  if (!g) throw new ErrorNegocio('NO_ENCONTRADO');
  if (version !== undefined && g.version !== version)
    throw new ErrorNegocio('GASTO_MODIFICADO');
  return g;
}

/** Gastos ordenados por id con `FOR UPDATE` (reintegro); alguno inexistente es 404. */
export async function bloquearGastos(tx: Tx, ids: readonly string[]) {
  const orden = [...new Set(ids)].sort();
  for (const id of orden)
    await tx.$executeRaw`SELECT 1 FROM gastos_caja_chica WHERE id = ${id}::uuid FOR UPDATE`;
  const gs = await tx.gastoCajaChica.findMany({
    where: { id: { in: orden } },
    orderBy: { id: 'asc' },
  });
  if (gs.length !== orden.length) throw new ErrorNegocio('NO_ENCONTRADO');
  return gs;
}
