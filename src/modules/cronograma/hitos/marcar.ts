import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Prisma } from '../../../generated/prisma/client.js';

type Tx = Prisma.TransactionClient;

export type MarcarHito = {
  id?: string;
  tareaId?: string;
  etapaId?: string;
  nombre: string;
  cuotaId?: string | null;
};

/**
 * CA-9.1: solo una cuota de hito del cronograma, del presupuesto de la obra,
 * todavía programada y sin otro hito.
 */
async function exigirCuotaVinculable(
  tx: Tx,
  presupuestoId: string,
  cuotaId: string,
  hitoId: string | null,
) {
  const c = await tx.cuota.findUnique({
    where: { id: cuotaId },
    select: {
      presupuestoId: true,
      disparadorTipo: true,
      estado: true,
      esSena: true,
      hito: { select: { id: true } },
    },
  });
  if (
    !c ||
    c.presupuestoId !== presupuestoId ||
    c.disparadorTipo !== 'HITO_CRONOGRAMA' ||
    c.esSena ||
    c.estado !== 'PROGRAMADA'
  )
    throw new ErrorNegocio(
      'CUOTA_NO_VINCULABLE',
      'La cuota tiene que ser de hito del cronograma, de esta obra y estar programada',
    );
  if (c.hito && c.hito.id !== hitoId)
    throw new ErrorNegocio(
      'CUOTA_NO_VINCULABLE',
      'La cuota ya está vinculada a otro hito',
    );
}

/** Marca (o cambia) el hito de una tarea o una etapa, en el lote. */
export async function marcarHito(
  tx: Tx,
  obraId: string,
  presupuestoId: string,
  c: MarcarHito,
) {
  if (Boolean(c.tareaId) === Boolean(c.etapaId))
    throw new ErrorNegocio(
      'VALIDACION',
      'El hito es de una tarea o de una etapa',
    );
  if (c.tareaId) {
    const t = await tx.tarea.findUnique({
      where: { id: c.tareaId },
      select: { obraId: true },
    });
    if (!t || t.obraId !== obraId)
      throw new ErrorNegocio('NO_ENCONTRADO', 'La tarea no es de esta obra');
  } else {
    const e = await tx.etapa.findUnique({
      where: { id: c.etapaId },
      select: { obraId: true },
    });
    if (!e || e.obraId !== obraId)
      throw new ErrorNegocio('NO_ENCONTRADO', 'La etapa no es de esta obra');
  }
  const previo = await tx.hito.findFirst({
    where: c.tareaId ? { tareaId: c.tareaId } : { etapaId: c.etapaId },
  });
  if (previo?.aprobadoEn) throw new ErrorNegocio('HITO_YA_APROBADO');
  if (c.cuotaId)
    await exigirCuotaVinculable(
      tx,
      presupuestoId,
      c.cuotaId,
      previo?.id ?? null,
    );
  const datos = {
    nombre: c.nombre,
    ...(c.cuotaId !== undefined && { cuotaId: c.cuotaId }),
  };
  if (previo) await tx.hito.update({ where: { id: previo.id }, data: datos });
  else
    await tx.hito.create({
      data: {
        ...(c.id && { id: c.id }),
        obraId,
        tareaId: c.tareaId ?? null,
        etapaId: c.etapaId ?? null,
        ...datos,
      },
    });
}

export async function quitarHito(tx: Tx, obraId: string, hitoId: string) {
  const h = await tx.hito.findUnique({ where: { id: hitoId } });
  if (!h || h.obraId !== obraId)
    throw new ErrorNegocio('NO_ENCONTRADO', 'El hito no es de esta obra');
  if (h.aprobadoEn) throw new ErrorNegocio('HITO_YA_APROBADO');
  await tx.hito.delete({ where: { id: hitoId } });
}
