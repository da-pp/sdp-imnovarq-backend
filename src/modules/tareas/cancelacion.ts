// Spec 007 (T029): la obra cancelada cierra sus tareas (estados.md, 005 RF-8).
import { Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { EVENTOS_OBRAS, type EventoObra } from '../obras/eventos.js';
import { CANCELABLES } from './dominio/estados.js';
import { aplicarTransicion, validarTransicion } from './transiciones.js';

const MOTIVO_CANCELACION = 'Obra cancelada';

/**
 * Las tareas cancelables pasan a Cancelada, con su asignación cerrada y el
 * bloqueo abierto terminado; Aprobada y Pagada quedan. Idempotente: una
 * segunda llamada no encuentra nada. Devuelve cuántas canceló.
 */
export function cancelarTareasDeObra(
  prisma: PrismaService,
  obraId: string,
): Promise<number> {
  return prisma.$transaction(async (tx) => {
    const ids = (
      await tx.tarea.findMany({
        where: { obraId, estado: { in: [...CANCELABLES] } },
        select: { id: true },
        orderBy: { id: 'asc' },
      })
    ).map((t) => t.id);
    const ahora = new Date();
    for (const id of ids) {
      const { tarea, destino } = await validarTransicion(tx, id, 'CANCELAR');
      if (tarea.asignacionVigenteId) {
        await tx.asignacionTarea.updateMany({
          where: { id: tarea.asignacionVigenteId, respuesta: null },
          data: { respuesta: 'CANCELADA', respondidaEn: ahora },
        });
        await tx.asignacionTarea.updateMany({
          where: { id: tarea.asignacionVigenteId, cerradaEn: null },
          data: { cerradaEn: ahora, motivoCierre: MOTIVO_CANCELACION },
        });
      }
      await tx.bloqueoTarea.updateMany({
        where: { tareaId: id, desbloqueadaEn: null },
        data: {
          desbloqueadaEn: ahora,
          comentarioDesbloqueo: MOTIVO_CANCELACION,
        },
      });
      await aplicarTransicion(tx, tarea, destino, {
        usuarioId: null,
        contratistaId: tarea.contratistaPrevistoId,
        motivo: MOTIVO_CANCELACION,
      });
    }
    return ids.length;
  });
}

/** La cancelación de la obra deja de llamar directo (N-020): consume el evento. */
@Injectable()
export class CancelacionTareas {
  constructor(private readonly prisma: PrismaService) {}

  @OnOutboxMessage(EVENTOS_OBRAS.cancelada, { consumer: 'tareas' })
  async alCancelarObra({ obraId }: EventoObra): Promise<void> {
    await cancelarTareasDeObra(this.prisma, obraId);
  }
}
