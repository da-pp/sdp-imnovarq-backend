// Spec 006 S1 y 007 S12: aprobación de un hito dentro de una transacción
// ajena (la de aprobar la tarea) o de la aprobación manual.
import type { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { AuditoriaService } from '../../auditoria/auditoria.service.js';
import { EVENTOS_CRONOGRAMA, type HitoAprobado } from '../eventos.js';

type Tx = Prisma.TransactionClient;

/**
 * Bloquea el hito, lo aprueba, audita y deja el evento para cobros. Con
 * `siYaAprobado: 'ignorar'` devuelve null si ya estaba aprobado (la tarea
 * hito aprobada a mano antes de la 007).
 */
export async function aprobarHito(
  tx: Tx,
  deps: { outbox: Outbox<Tx>; auditoria: AuditoriaService },
  datos: {
    hitoId: string;
    obraId: string;
    usuarioId: string;
    ahora: Date;
    siYaAprobado: 'error' | 'ignorar';
  },
) {
  const [fila] = await tx.$queryRaw<
    { obra_id: string; aprobado_en: Date | null }[]
  >`SELECT obra_id, aprobado_en FROM hitos WHERE id = ${datos.hitoId}::uuid FOR UPDATE`;
  if (!fila || fila.obra_id !== datos.obraId)
    throw new ErrorNegocio('NO_ENCONTRADO');
  if (fila.aprobado_en) {
    if (datos.siYaAprobado === 'ignorar') return null;
    throw new ErrorNegocio('HITO_YA_APROBADO');
  }
  const h = await tx.hito.update({
    where: { id: datos.hitoId },
    data: { aprobadoEn: datos.ahora, aprobadoPor: datos.usuarioId },
  });
  await deps.auditoria.registrar(
    {
      accion: 'HITO_APROBADO',
      usuarioId: datos.usuarioId,
      entidad: 'hito',
      entidadId: h.id,
      obraId: datos.obraId,
      detalle: { nombre: h.nombre, cuotaId: h.cuotaId, tareaId: h.tareaId },
    },
    tx,
  );
  if (h.cuotaId)
    await deps.outbox.add(tx, {
      topic: EVENTOS_CRONOGRAMA.hitoAprobado,
      key: `hito-${h.cuotaId}`,
      payload: {
        obraId: datos.obraId,
        hitoId: h.id,
        cuotaId: h.cuotaId,
      } satisfies HitoAprobado,
    });
  return h;
}
