// Spec 009 (plan §4): toda escritura de estado de pedidos y entregas pasa por
// acá (Constitución IV). Bloquea con FOR UPDATE, compara la `version` leída y
// deja el cambio en su tabla.
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type {
  EstadoEntrega,
  EstadoPedidoMaterial,
  Prisma,
} from '../../generated/prisma/client.js';
import type { Resultado } from './dominio/estados.js';

export type Tx = Prisma.TransactionClient;

export function exigir<E>(r: Resultado<E>, que: string): E {
  if (r.ok) return r.a;
  throw new ErrorNegocio(
    r.error,
    r.error === 'SIN_PERMISO' ? undefined : `No se puede ${que} en este estado`,
  );
}

export async function bloquearPedido(tx: Tx, id: string, version?: number) {
  await tx.$executeRaw`SELECT 1 FROM pedidos_material_tarea WHERE id = ${id}::uuid FOR UPDATE`;
  const p = await tx.pedidoMaterialTarea.findUnique({ where: { id } });
  if (!p) throw new ErrorNegocio('NO_ENCONTRADO');
  if (version !== undefined && p.version !== version)
    throw new ErrorNegocio('PEDIDO_MODIFICADO');
  return p;
}

export async function bloquearEntrega(tx: Tx, id: string, version?: number) {
  await tx.$executeRaw`SELECT 1 FROM entregas_material WHERE id = ${id}::uuid FOR UPDATE`;
  const e = await tx.entregaMaterial.findUnique({ where: { id } });
  if (!e) throw new ErrorNegocio('NO_ENCONTRADO');
  if (version !== undefined && e.version !== version)
    throw new ErrorNegocio('ENTREGA_MODIFICADA');
  return e;
}

/** Nuevo estado del pedido (con `version + 1`) y su registro. */
export async function cambiarPedido(
  tx: Tx,
  p: { id: string; estado: EstadoPedidoMaterial },
  a: EstadoPedidoMaterial,
  datos: {
    usuarioId: string | null;
    motivo?: string | null;
    extra?: Prisma.PedidoMaterialTareaUncheckedUpdateInput;
  },
) {
  const r = await tx.pedidoMaterialTarea.update({
    where: { id: p.id },
    data: { ...datos.extra, estado: a, version: { increment: 1 } },
  });
  await tx.cambioEstadoPedido.create({
    data: {
      pedidoId: p.id,
      de: p.estado,
      a,
      usuarioId: datos.usuarioId,
      motivo: datos.motivo ?? null,
    },
  });
  return r;
}

/** Nuevo estado de la entrega (con `version + 1`) y su registro; también reprogramaciones (de = a). */
export async function cambiarEntrega(
  tx: Tx,
  e: { id: string; estado: EstadoEntrega; fecha: Date | null },
  a: EstadoEntrega,
  datos: {
    usuarioId: string | null;
    motivo?: string | null;
    extra?: Prisma.EntregaMaterialUncheckedUpdateInput;
    fechaNueva?: Date | null;
  },
) {
  const r = await tx.entregaMaterial.update({
    where: { id: e.id },
    data: { ...datos.extra, estado: a, version: { increment: 1 } },
  });
  await tx.cambioEstadoEntrega.create({
    data: {
      entregaId: e.id,
      de: e.estado,
      a,
      usuarioId: datos.usuarioId,
      motivo: datos.motivo ?? null,
      fechaAnterior: datos.fechaNueva !== undefined ? e.fecha : null,
      fechaNueva: datos.fechaNueva ?? null,
    },
  });
  return r;
}
