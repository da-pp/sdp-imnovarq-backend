import type { ContextoPeticion } from '../../common/contexto.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AuditoriaService } from '../auditoria/auditoria.service.js';

export type MotivoExpiracion = 'USUARIO_INACTIVO' | 'SIS_INACTIVO';

/**
 * Aceptada → Expirada anticipada (estados.md, T057 y T059): cierra las
 * solicitudes de soporte aceptadas en las que participa `cuentaId`, como
 * usuario observado o como Sis solicitante. Va dentro de la transacción que
 * cambia el estado de la cuenta; el `updateMany` condicionado garantiza un
 * solo `SOPORTE_EXPIRADA` por solicitud aunque haya operaciones en paralelo.
 * Es una función y no un servicio para no crear dependencias entre módulos.
 */
export async function expirarSolicitudesDe(
  tx: Prisma.TransactionClient,
  auditoria: AuditoriaService,
  datos: {
    cuentaId: string;
    autorId: string;
    ahora: Date;
    contexto: ContextoPeticion;
    /** Limita a una solicitud (la del token que se está usando). */
    solicitudId?: string;
  },
): Promise<number> {
  const { cuentaId, autorId, ahora, contexto, solicitudId } = datos;
  const abiertas = await tx.solicitudSoporte.findMany({
    where: {
      estado: 'ACEPTADA',
      OR: [{ usuarioId: cuentaId }, { solicitanteId: cuentaId }],
      ...(solicitudId ? { id: solicitudId } : {}),
    },
    select: { id: true, usuarioId: true, solicitanteId: true },
  });
  let cerradas = 0;
  for (const s of abiertas) {
    const { count } = await tx.solicitudSoporte.updateMany({
      where: { id: s.id, estado: 'ACEPTADA' },
      data: { estado: 'EXPIRADA', fin: ahora },
    });
    if (count !== 1) continue;
    cerradas++;
    const motivo: MotivoExpiracion =
      s.usuarioId === cuentaId ? 'USUARIO_INACTIVO' : 'SIS_INACTIVO';
    await auditoria.registrar(
      {
        accion: 'SOPORTE_EXPIRADA',
        usuarioId: autorId,
        contexto,
        entidad: 'solicitud_soporte',
        entidadId: s.id,
        detalle: {
          motivo,
          usuarioObservado: s.usuarioId,
          solicitante: s.solicitanteId,
        },
      },
      tx,
    );
  }
  return cerradas;
}
