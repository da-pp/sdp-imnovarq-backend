// Spec 007: toda transición de la tarea pasa por acá (Constitución IV):
// valida la versión (bloqueo optimista) y la máquina de estados, bloquea la
// fila y deja el cambio en cambios_estado_tarea.
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  type AccionTarea,
  type EstadoObra,
  type EstadoTarea,
  obraPermite,
  siguiente,
} from './dominio/estados.js';

type Tx = Prisma.TransactionClient;

const MENSAJE_OBRA: Partial<Record<AccionTarea, string>> = {
  INICIAR: 'La obra tiene que estar en curso para iniciar la tarea',
  BLOQUEAR: 'La obra tiene que estar en curso',
  ENTREGAR: 'La obra tiene que estar en curso para entregar',
};

/**
 * Bloquea la tarea (`FOR UPDATE`), compara `version` (si viene) y valida la
 * acción contra el estado de la tarea y el de su obra. Devuelve el destino.
 */
export async function validarTransicion(
  tx: Tx,
  tareaId: string,
  accion: AccionTarea,
  version?: number,
) {
  await tx.$executeRaw`SELECT 1 FROM tareas WHERE id = ${tareaId}::uuid FOR UPDATE`;
  const t = await tx.tarea.findUniqueOrThrow({
    where: { id: tareaId },
    include: { obra: { select: { estado: true, id: true, nombre: true } } },
  });
  if (version !== undefined && t.version !== version)
    throw new ErrorNegocio('TAREA_MODIFICADA');
  const destino = siguiente(t.estado, accion);
  if (!destino)
    throw new ErrorNegocio(
      'TRANSICION_INVALIDA',
      `No se puede ${accion.toLowerCase().replace('_', ' ')} una tarea en estado ${t.estado}`,
    );
  if (!obraPermite(t.obra.estado as EstadoObra, accion))
    throw new ErrorNegocio(
      'TRANSICION_INVALIDA',
      MENSAJE_OBRA[accion] ?? 'La obra no admite esta acción en su estado',
    );
  return { tarea: t, destino };
}

/** Escribe el nuevo estado (con `version + 1`) y el registro del cambio. */
export async function aplicarTransicion(
  tx: Tx,
  t: { id: string; estado: EstadoTarea },
  destino: EstadoTarea,
  datos: {
    usuarioId: string | null;
    contratistaId?: string | null;
    motivo?: string | null;
    extra?: Prisma.TareaUpdateInput;
  },
) {
  await tx.tarea.update({
    where: { id: t.id },
    data: { ...datos.extra, estado: destino, version: { increment: 1 } },
  });
  await tx.cambioEstadoTarea.create({
    data: {
      tareaId: t.id,
      de: t.estado,
      a: destino,
      motivo: datos.motivo ?? null,
      contratistaId: datos.contratistaId ?? null,
      usuarioId: datos.usuarioId,
    },
  });
}
