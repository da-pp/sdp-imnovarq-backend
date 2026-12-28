// Spec 014 (plan §4, §6.6): bloqueos y el historial del encargo. Orden:
// obra (FOR SHARE) → encargo (FOR UPDATE + versión) → pago.
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type {
  EstadoEncargo,
  EstadoObra,
} from '../../generated/prisma/enums.js';

type Tx = Prisma.TransactionClient;

/** La obra con FOR SHARE: su estado no cambia mientras dura la transacción. */
export async function bloquearObraCompartida(
  tx: Tx,
  obraId: string,
): Promise<EstadoObra> {
  const [o] = await tx.$queryRaw<{ estado: EstadoObra }[]>`
    SELECT estado::text AS estado FROM obras WHERE id = ${obraId}::uuid FOR SHARE`;
  if (!o) throw new ErrorNegocio('NO_ENCONTRADO');
  return o.estado;
}

/** El encargo con FOR UPDATE; con otra versión, 409 ENCARGO_MODIFICADO. */
export async function bloquearEncargo(tx: Tx, id: string, version: number) {
  await tx.$executeRaw`SELECT 1 FROM encargos WHERE id = ${id}::uuid FOR UPDATE`;
  const e = await tx.encargo.findUnique({ where: { id } });
  if (!e) throw new ErrorNegocio('NO_ENCONTRADO');
  if (e.version !== version) throw new ErrorNegocio('ENCARGO_MODIFICADO');
  return e;
}

/** El pago al proveedor con FOR UPDATE; con otra versión, 409 PAGO_PROVEEDOR_MODIFICADO. */
export async function bloquearPago(tx: Tx, id: string, version: number) {
  await tx.$executeRaw`SELECT 1 FROM pagos_proveedor WHERE id = ${id}::uuid FOR UPDATE`;
  const p = await tx.pagoProveedor.findUnique({ where: { id } });
  if (!p) throw new ErrorNegocio('NO_ENCONTRADO');
  if (p.version !== version)
    throw new ErrorNegocio('PAGO_PROVEEDOR_MODIFICADO');
  return p;
}

/** Fila del historial (Constitución IV): activación, reprogramación o recepción. */
export function registrarCambio(
  tx: Tx,
  encargoId: string,
  c: {
    de: EstadoEncargo | null;
    a: EstadoEncargo;
    fechaAnterior?: Date | null;
    fechaNueva?: Date | null;
    motivo?: string | null;
    usuarioId?: string | null;
  },
) {
  return tx.cambioEncargo.create({
    data: {
      encargoId,
      de: c.de,
      a: c.a,
      fechaAnterior: c.fechaAnterior ?? null,
      fechaNueva: c.fechaNueva ?? null,
      motivo: c.motivo ?? null,
      usuarioId: c.usuarioId ?? null,
    },
  });
}
