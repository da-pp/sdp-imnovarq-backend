import type { ContextoPeticion } from '../../common/contexto.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AuditoriaService } from '../auditoria/auditoria.service.js';

export type MotivoExpiracion =
  'USUARIO_INACTIVO' | 'SIS_INACTIVO' | 'PERFIL_CAMBIADO';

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
    /**
     * T060: la cuenta solo como observada y con este motivo (la nueva
     * Arquitecta: su consentimiento se dio con otro perfil).
     */
    comoObservada?: 'PERFIL_CAMBIADO';
  },
): Promise<number> {
  const { cuentaId, autorId, ahora, contexto, solicitudId, comoObservada } =
    datos;
  const deLaCuenta = {
    estado: 'ACEPTADA' as const,
    ...(comoObservada
      ? { usuarioId: cuentaId }
      : { OR: [{ usuarioId: cuentaId }, { solicitanteId: cuentaId }] }),
    ...(solicitudId ? { id: solicitudId } : {}),
  };
  // T060 · N17: las que ya vencieron por plazo (el vencimiento es perezoso)
  // solo se marcan Expirada, con su fin original y sin auditar.
  await tx.solicitudSoporte.updateMany({
    where: { ...deLaCuenta, fin: { lte: ahora } },
    data: { estado: 'EXPIRADA' },
  });
  const abiertas = await tx.solicitudSoporte.findMany({
    where: { ...deLaCuenta, fin: { gt: ahora } },
    select: { id: true, usuarioId: true, solicitanteId: true },
  });
  let cerradas = 0;
  for (const s of abiertas) {
    const { count } = await tx.solicitudSoporte.updateMany({
      where: { id: s.id, estado: 'ACEPTADA', fin: { gt: ahora } },
      data: { estado: 'EXPIRADA', fin: ahora },
    });
    if (count !== 1) continue;
    cerradas++;
    const motivo: MotivoExpiracion =
      comoObservada ??
      (s.usuarioId === cuentaId ? 'USUARIO_INACTIVO' : 'SIS_INACTIVO');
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

/**
 * T061: Pendiente → Rechazada automático (estados.md) cuando la cuenta
 * observada o el Sis solicitante dejan de estar activos; así una solicitud
 * vieja no puede aceptarse tras un desbloqueo. Dentro de la misma transacción.
 */
export async function rechazarPendientesDe(
  tx: Prisma.TransactionClient,
  auditoria: AuditoriaService,
  datos: { cuentaId: string; autorId: string; contexto: ContextoPeticion },
): Promise<number> {
  const { cuentaId, autorId, contexto } = datos;
  const pendientes = await tx.solicitudSoporte.findMany({
    where: {
      estado: 'PENDIENTE',
      OR: [{ usuarioId: cuentaId }, { solicitanteId: cuentaId }],
    },
    select: { id: true, usuarioId: true, solicitanteId: true },
  });
  let rechazadas = 0;
  for (const s of pendientes) {
    const { count } = await tx.solicitudSoporte.updateMany({
      where: { id: s.id, estado: 'PENDIENTE' },
      data: { estado: 'RECHAZADA' },
    });
    if (count !== 1) continue;
    rechazadas++;
    await auditoria.registrar(
      {
        accion: 'SOPORTE_RECHAZADA',
        usuarioId: autorId,
        contexto,
        entidad: 'solicitud_soporte',
        entidadId: s.id,
        detalle: {
          motivo:
            s.usuarioId === cuentaId ? 'USUARIO_INACTIVO' : 'SIS_INACTIVO',
          usuarioObservado: s.usuarioId,
          solicitante: s.solicitanteId,
          automatica: true,
        },
      },
      tx,
    );
  }
  return rechazadas;
}
