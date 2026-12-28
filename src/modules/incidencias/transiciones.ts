// Spec 015 (plan §4, §6.4): bloqueos y el historial de la incidencia. Orden:
// obra (FOR SHARE, en el alta) → incidencia (FOR UPDATE + versión) → tarea
// (FOR UPDATE, dentro del puerto BLOQUEO_TAREAS).
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type {
  AccionIncidencia,
  EstadoIncidencia,
  EstadoObra,
} from '../../generated/prisma/enums.js';
import { obraAdmiteGestion } from './dominio/reglas.js';

type Tx = Prisma.TransactionClient;

/** La obra con FOR SHARE: su estado no cambia mientras dura el alta. */
export async function bloquearObraCompartida(
  tx: Tx,
  obraId: string,
): Promise<EstadoObra> {
  const [o] = await tx.$queryRaw<{ estado: EstadoObra }[]>`
    SELECT estado::text AS estado FROM obras WHERE id = ${obraId}::uuid FOR SHARE`;
  if (!o) throw new ErrorNegocio('NO_ENCONTRADO');
  return o.estado;
}

/** La incidencia con FOR UPDATE (la versión se compara después del rol, exigirVersion). */
export async function bloquearIncidencia(tx: Tx, id: string) {
  await tx.$executeRaw`SELECT 1 FROM incidencias WHERE id = ${id}::uuid FOR UPDATE`;
  const i = await tx.incidencia.findUnique({
    where: { id },
    include: { obra: { select: { id: true, estado: true, clienteId: true } } },
  });
  if (!i) throw new ErrorNegocio('NO_ENCONTRADO');
  return i;
}

/** 409 INCIDENCIA_MODIFICADA si la versión pedida no es la vigente. */
export function exigirVersion(actual: number, pedida: number) {
  if (actual !== pedida) throw new ErrorNegocio('INCIDENCIA_MODIFICADA');
}

/** Fila del historial (Constitución IV), con su comentario (H11). */
export function registrarEvento(
  tx: Tx,
  incidenciaId: string,
  e: {
    accion: AccionIncidencia;
    de: EstadoIncidencia | null;
    a: EstadoIncidencia;
    usuarioId: string;
    comentario?: string | null;
    comentarioVisible?: boolean;
    responsableId?: string | null;
    detalle?: Prisma.InputJsonValue;
  },
) {
  return tx.eventoIncidencia.create({
    data: {
      incidenciaId,
      accion: e.accion,
      de: e.de,
      a: e.a,
      usuarioId: e.usuarioId,
      comentario: e.comentario ?? null,
      comentarioVisible: e.comentarioVisible ?? false,
      responsableId: e.responsableId ?? null,
      detalle: e.detalle,
    },
  });
}

/** H9: asignar, resolver, cerrar, reabrir y editar con la obra en cualquier estado salvo Cerrada. */
export function exigirObraConGestion(estado: EstadoObra) {
  if (!obraAdmiteGestion(estado))
    throw new ErrorNegocio(
      'TRANSICION_INVALIDA',
      'Con la obra cerrada no se gestionan incidencias',
    );
}
