// Spec 007, RF-11: lee de la base lo que necesita el cálculo puro de avance.
import type { Prisma } from '../../../generated/prisma/client.js';
import type { TareaParaAvance } from './avance.js';

type Lector = Pick<Prisma.TransactionClient, 'tarea'>;

/** Tareas de las obras con sus ítems (a la cantidad de la tarea) y el precio de su partida. */
export async function tareasParaAvance(
  db: Lector,
  obraIds: readonly string[],
): Promise<Map<string, TareaParaAvance[]>> {
  const filas = await db.tarea.findMany({
    where: { obraId: { in: [...obraIds] } },
    select: {
      obraId: true,
      estado: true,
      partida: { select: { precio: true } },
      items: {
        select: {
          cantidad: true,
          item: {
            select: {
              precioMo: true,
              precioMat: true,
              costoMo: true,
              costoMat: true,
              matACargoCliente: true,
            },
          },
        },
      },
    },
  });
  const porObra = new Map<string, TareaParaAvance[]>(
    obraIds.map((id) => [id, []]),
  );
  for (const t of filas)
    porObra.get(t.obraId)?.push({
      estado: t.estado,
      precioPartida: t.partida?.precio.toString() ?? null,
      items: t.items.map((i) => ({
        cantidad: i.cantidad.toString(),
        precioMo: i.item.precioMo.toString(),
        precioMat: i.item.precioMat.toString(),
        costoMo: i.item.costoMo.toString(),
        costoMat: i.item.costoMat.toString(),
        matACargoCliente: i.item.matACargoCliente,
      })),
    });
  return porObra;
}
