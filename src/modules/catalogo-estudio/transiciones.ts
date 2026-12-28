// Spec 013 (plan §6.6, §10): bloqueos del catálogo en orden fijo. Obra
// `FOR SHARE` → producto (`FOR SHARE`) o venta (`FOR UPDATE`) → pago (con
// `version`). El catálogo nunca bloquea selecciones: terminaciones bloquea la
// selección antes de llamar al puerto.
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { EstadoObra } from '../../generated/prisma/enums.js';
import type { Tx } from './acceso.js';

/** Estado de la obra con `FOR SHARE`: una cancelación simultánea espera al commit. */
export async function bloquearObraCompartida(tx: Tx, obraId: string) {
  const [o] = await tx.$queryRaw<{ estado: EstadoObra; cliente_id: string }[]>`
    SELECT estado, cliente_id FROM obras WHERE id = ${obraId}::uuid FOR SHARE`;
  if (!o) throw new ErrorNegocio('NO_ENCONTRADO');
  return { estado: o.estado, clienteId: o.cliente_id };
}

/** La venta con `FOR UPDATE`, sus líneas y su pago vivo (SUBIDO o VALIDADO), si hay. */
export async function bloquearVenta(tx: Tx, id: string) {
  await tx.$executeRaw`SELECT 1 FROM ventas WHERE id = ${id}::uuid FOR UPDATE`;
  const v = await tx.venta.findUnique({
    where: { id },
    include: {
      lineas: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      pagos: {
        where: { estado: { in: ['SUBIDO', 'VALIDADO'] } },
        select: { estado: true },
      },
    },
  });
  if (!v) throw new ErrorNegocio('NO_ENCONTRADO');
  return { ...v, pagoVivo: v.pagos[0]?.estado ?? null };
}

/** El pago con `FOR UPDATE`; versión vieja: 409 PAGO_VENTA_MODIFICADO. */
export async function bloquearPago(tx: Tx, id: string, version?: number) {
  await tx.$executeRaw`SELECT 1 FROM pagos_venta WHERE id = ${id}::uuid FOR UPDATE`;
  const p = await tx.pagoVenta.findUnique({ where: { id } });
  if (!p) throw new ErrorNegocio('NO_ENCONTRADO');
  if (version !== undefined && p.version !== version)
    throw new ErrorNegocio('PAGO_VENTA_MODIFICADO');
  return p;
}
