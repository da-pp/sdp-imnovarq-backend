import type { Prisma } from '../../generated/prisma/client.js';

/**
 * Los ítems que vienen del catálogo toman sus valores actuales (CA-3.3 al
 * actualizar un borrador, CA-17.2 al regenerar). Los materiales a cargo del
 * cliente siguen en cero.
 */
export async function preciosActuales(
  tx: Prisma.TransactionClient,
  presupuestoId: string,
): Promise<void> {
  const items = await tx.itemPresupuesto.findMany({
    where: { ambiente: { presupuestoId }, itemCatalogoId: { not: null } },
    include: { itemCatalogo: true },
  });
  for (const i of items) {
    const c = i.itemCatalogo!;
    await tx.itemPresupuesto.update({
      where: { id: i.id },
      data: {
        costoMo: c.costoMo,
        precioMo: c.precioMo,
        costoMat: i.matACargoCliente ? 0 : c.costoMat,
        precioMat: i.matACargoCliente ? 0 : c.precioMat,
      },
    });
  }
}
