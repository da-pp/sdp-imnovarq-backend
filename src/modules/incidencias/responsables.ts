// Spec 015 (CA-3.1, plan §4): quién puede ser responsable de una incidencia.
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { Perfil } from '../../generated/prisma/enums.js';

type Tx = Prisma.TransactionClient;

export type Candidato = { usuarioId: string; nombre: string; perfil: Perfil };

const nombreDe = (u: { nombre: string; apellido: string }) =>
  [u.nombre, u.apellido].filter(Boolean).join(' ');

/**
 * Los contratistas activos con una asignación en una tarea no cancelada de
 * la obra (vigente o pasada), Administración activa y la Arquitecta activa.
 */
export async function candidatos(tx: Tx, obraId: string): Promise<Candidato[]> {
  const usuarios = await tx.usuario.findMany({
    where: {
      estado: 'ACTIVA',
      OR: [
        { perfil: { in: ['ARQUITECTA', 'ADMINISTRACION'] } },
        {
          perfil: 'CONTRATISTA',
          asignacionesTarea: {
            some: { tarea: { obraId, estado: { not: 'CANCELADA' } } },
          },
        },
      ],
    },
    select: { id: true, nombre: true, apellido: true, perfil: true },
    orderBy: [{ perfil: 'asc' }, { nombre: 'asc' }, { id: 'asc' }],
  });
  return usuarios.map((u) => ({
    usuarioId: u.id,
    nombre: nombreDe(u),
    perfil: u.perfil,
  }));
}

/** CA-3.1: si no es candidato, 422 RESPONSABLE_INVALIDO. */
export async function exigirCandidato(
  tx: Tx,
  obraId: string,
  usuarioId: string,
) {
  if (!(await candidatos(tx, obraId)).some((c) => c.usuarioId === usuarioId))
    throw new ErrorNegocio(
      'RESPONSABLE_INVALIDO',
      'Solo puede ser responsable un contratista de la obra, Administración o la Arquitecta',
    );
}
