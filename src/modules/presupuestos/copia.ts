import type { Prisma } from '../../generated/prisma/client.js';
import type { PresupuestoCompleto } from './carga.js';

/**
 * Copia el contenido de un presupuesto a otro recién creado: ambientes con sus
 * ítems, partidas (otra vez pendientes), plan y cláusulas. La usan «duplicar»
 * (RF-11), «nueva versión» (RF-16) y «regenerar» (RF-17). `partidas` limita
 * qué partidas se copian (regenerar solo las pendientes vencidas).
 */
export async function copiarContenido(
  tx: Prisma.TransactionClient,
  origen: PresupuestoCompleto,
  destinoId: string,
  o: { partidas?: string[] } = {},
): Promise<void> {
  for (const a of origen.ambientes) {
    const nuevo = await tx.ambientePresupuesto.create({
      data: { presupuestoId: destinoId, nombre: a.nombre, orden: a.orden },
    });
    if (a.items.length)
      await tx.itemPresupuesto.createMany({
        data: a.items.map((i) => ({
          ambienteId: nuevo.id,
          itemCatalogoId: i.itemCatalogoId,
          rubroId: i.rubroId,
          descripcion: i.descripcion,
          unidad: i.unidad,
          cantidad: i.cantidad,
          costoMo: i.costoMo,
          precioMo: i.precioMo,
          costoMat: i.costoMat,
          precioMat: i.precioMat,
          rendimiento: i.rendimiento,
          matACargoCliente: i.matACargoCliente,
          orden: i.orden,
        })),
      });
  }
  const partidas = o.partidas
    ? origen.partidas.filter((p) => o.partidas!.includes(p.id))
    : origen.partidas;
  if (partidas.length)
    await tx.partida.createMany({
      data: partidas.map((p, i) => ({
        presupuestoId: destinoId,
        numero: i + 1,
        titulo: p.titulo,
        vinietas: p.vinietas,
        incluye: p.incluye,
        noIncluye: p.noIncluye,
        planoKey: p.planoKey,
        costo: p.costo,
        precio: p.precio,
      })),
    });
  if (origen.cuotas.length)
    await tx.cuotaPlan.createMany({
      data: origen.cuotas.map((c) => ({
        presupuestoId: destinoId,
        numero: c.numero,
        monto: c.monto,
        porcentaje: c.porcentaje,
        disparadorTipo: c.disparadorTipo,
        disparadorValor: c.disparadorValor ?? undefined,
      })),
    });
  if (origen.clausulas.length)
    await tx.clausulaPresupuesto.createMany({
      data: origen.clausulas.map((c) => ({
        presupuestoId: destinoId,
        orden: c.orden,
        clausulaId: c.clausulaId,
        titulo: c.titulo,
        texto: c.texto,
        textoFinal: c.textoFinal,
      })),
    });
}
