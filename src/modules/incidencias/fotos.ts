// Spec 015 (regla 1, H3, plan §4): las fotos de apertura y de resolución se
// suben antes por tus (entidadId = obra) y se referencian por id.
import { ArchivoInvalido422 } from '../../common/errores/archivo-invalido-422.js';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { MomentoFotoIncidencia } from '../../generated/prisma/enums.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';

type Tx = Prisma.TransactionClient;

export const ENTIDAD_FOTO = 'incidencia-foto';
export const ENTIDAD_FOTO_RECLAMO = 'reclamo-foto';
export type EntidadFoto = typeof ENTIDAD_FOTO | typeof ENTIDAD_FOTO_RECLAMO;

/**
 * Entre 1 y 10 archivos de esa entidad, de la obra, subidos por `u` y sin
 * usar: ninguno, 422 FOTO_REQUERIDA; alguno que no cumple, 422
 * ARCHIVO_INVALIDO. Los archivos quedan bloqueados hasta el fin de la
 * transacción (dos altas con la misma foto se serializan).
 */
export async function exigirFotos(
  tx: Tx,
  d: { obraId: string; ids: string[]; u: UsuarioActual; entidad: EntidadFoto },
) {
  if (d.ids.length === 0) throw new ErrorNegocio('FOTO_REQUERIDA');
  await tx.$executeRaw`SELECT 1 FROM archivos WHERE id = ANY(${d.ids}::uuid[]) FOR UPDATE`;
  const archivos = await tx.archivo.findMany({
    where: { id: { in: d.ids } },
    include: { fotoIncidencia: { select: { id: true } } },
  });
  const validos = archivos.filter(
    (a) =>
      a.entidad === d.entidad &&
      a.entidadId === d.obraId &&
      a.subidoPorId === d.u.id &&
      !a.fotoIncidencia,
  );
  if (validos.length !== d.ids.length)
    throw new ArchivoInvalido422(
      'Alguna foto no es de esta obra, no la subiste vos o ya se usó',
    );
}

/** Enlaza las fotos con la incidencia y el evento (inmutables, H3). */
export function vincularFotos(
  tx: Tx,
  d: {
    incidenciaId: string;
    eventoId: string;
    momento: MomentoFotoIncidencia;
    ids: string[];
    usuarioId: string;
  },
) {
  return tx.fotoIncidencia.createMany({
    data: d.ids.map((archivoId) => ({
      incidenciaId: d.incidenciaId,
      eventoId: d.eventoId,
      archivoId,
      momento: d.momento,
      subidaPor: d.usuarioId,
    })),
  });
}
