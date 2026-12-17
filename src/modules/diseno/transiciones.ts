// Spec 008 (plan §6): toda escritura de estado pasa por acá (Constitución IV).
// Bloquea con FOR UPDATE en orden obra → ambiente → versión → marcador, compara
// la `version` leída y deja el cambio en su tabla.
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type {
  EstadoObservacion,
  EstadoVersionDiseno,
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

const comparar = (actual: number, leida?: number) => {
  if (leida !== undefined && actual !== leida)
    throw new ErrorNegocio('DISENO_MODIFICADO');
};

export async function bloquearObra(tx: Tx, obraId: string) {
  await tx.$executeRaw`SELECT 1 FROM obras WHERE id = ${obraId}::uuid FOR UPDATE`;
  return tx.obra.findUniqueOrThrow({ where: { id: obraId } });
}

export async function bloquearAmbiente(
  tx: Tx,
  ambienteId: string,
  version?: number,
) {
  await tx.$executeRaw`SELECT 1 FROM ambientes_diseno WHERE id = ${ambienteId}::uuid FOR UPDATE`;
  const a = await tx.ambienteDiseno.findUniqueOrThrow({
    where: { id: ambienteId },
  });
  comparar(a.version, version);
  return a;
}

export async function bloquearVersion(
  tx: Tx,
  versionId: string,
  version?: number,
) {
  await tx.$executeRaw`SELECT 1 FROM versiones_diseno WHERE id = ${versionId}::uuid FOR UPDATE`;
  const v = await tx.versionDiseno.findUniqueOrThrow({
    where: { id: versionId },
  });
  comparar(v.version, version);
  return v;
}

export async function bloquearMarcador(
  tx: Tx,
  marcadorId: string,
  version?: number,
) {
  await tx.$executeRaw`SELECT 1 FROM marcadores_diseno WHERE id = ${marcadorId}::uuid FOR UPDATE`;
  const m = await tx.marcadorDiseno.findUniqueOrThrow({
    where: { id: marcadorId },
  });
  comparar(m.version, version);
  return m;
}

/** Nuevo estado de la versión (con `version + 1`) y su registro. */
export async function cambiarVersion(
  tx: Tx,
  v: { id: string; estado: EstadoVersionDiseno },
  a: EstadoVersionDiseno,
  datos: {
    usuarioId: string | null;
    motivo?: string | null;
    extra?: Prisma.VersionDisenoUpdateInput;
  },
) {
  const r = await tx.versionDiseno.update({
    where: { id: v.id },
    data: { ...datos.extra, estado: a, version: { increment: 1 } },
  });
  await tx.cambioEstadoVersionDiseno.create({
    data: {
      versionId: v.id,
      de: v.estado,
      a,
      usuarioId: datos.usuarioId,
      motivo: datos.motivo ?? null,
    },
  });
  return r;
}

/** Nuevo estado de la observación (con `version + 1`) y su registro. */
export async function cambiarObservacion(
  tx: Tx,
  m: { id: string; estado: EstadoObservacion },
  a: EstadoObservacion,
  datos: {
    usuarioId: string;
    comentario?: string | null;
    versionResolventeId?: string | null;
  },
) {
  const r = await tx.marcadorDiseno.update({
    where: { id: m.id },
    data: {
      estado: a,
      version: { increment: 1 },
      ...(datos.versionResolventeId
        ? { resueltoEnVersionId: datos.versionResolventeId }
        : {}),
    },
  });
  await tx.cambioEstadoObservacion.create({
    data: {
      marcadorId: m.id,
      de: m.estado,
      a,
      usuarioId: datos.usuarioId,
      comentario: datos.comentario ?? null,
      versionResolventeId: datos.versionResolventeId ?? null,
    },
  });
  return r;
}

/**
 * H3: cualquier respuesta del cliente en un ambiente cuenta para la versión
 * publicada vigente (corta el recordatorio de CA-6.5).
 */
export async function respondioElCliente(
  tx: Tx,
  ambienteId: string,
  ahora: Date,
) {
  await tx.versionDiseno.updateMany({
    where: { ambienteId, estado: 'PUBLICADA' },
    data: { respuestaClienteEn: ahora },
  });
}

/** Nombres de ambiente del checklist de la obra, en su orden. */
export async function ambientesDelChecklist(
  tx: Pick<Tx, 'itemChecklist'>,
  obraId: string,
): Promise<string[]> {
  const filas = await tx.itemChecklist.findMany({
    where: { obraId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { ambiente: true },
  });
  return [...new Set(filas.map((f) => f.ambiente))];
}
