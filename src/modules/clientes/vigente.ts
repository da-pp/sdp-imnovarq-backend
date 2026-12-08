import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { Prisma } from '../../generated/prisma/client.js';

/**
 * Citas, relevamientos y contactos externos solo para clientes no inactivos
 * (H15). Se llama dentro de la transacción del alta: el `FOR SHARE` hace que
 * una inactivación simultánea espere a que termine (o que esta la vea).
 */
export async function exigirClienteVigente(
  tx: Prisma.TransactionClient,
  clienteId: string,
): Promise<void> {
  const [ficha] = await tx.$queryRaw<{ estado: string }[]>`
    SELECT estado::text FROM clientes WHERE id = ${clienteId}::uuid FOR SHARE`;
  if (!ficha) throw new ErrorNegocio('NO_ENCONTRADO');
  if (ficha.estado === 'INACTIVO') throw new ErrorNegocio('CLIENTE_INACTIVO');
}
