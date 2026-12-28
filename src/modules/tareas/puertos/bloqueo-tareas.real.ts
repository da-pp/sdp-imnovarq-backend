// Spec 015 (plan §4, §6.4, regla 4): la incidencia `Bloqueo de tarea` bloquea
// y desbloquea la tarea dentro de su propia transacción. Reutiliza la máquina
// de la 007, `bloqueos_tarea` (con la incidencia), los eventos
// tareas.bloqueada y tareas.desbloqueada (cronograma y avisos) y el barrido
// de horas perdidas. Solo depende de Prisma, el outbox, la auditoría y el
// reloj (globales).
import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import { obraPermite } from '../dominio/estados.js';
import { EVENTOS_TAREAS, type EventoTarea } from '../eventos.js';
import { aplicarTransicion, validarTransicion } from '../transiciones.js';
import type { BloqueoTareasPort } from './puertos.js';

type Tx = Prisma.TransactionClient;

@Injectable()
export class BloqueoTareasReal implements BloqueoTareasPort {
  constructor(
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** 015 CA-4.1 y CA-4.3: EN_CURSO → BLOQUEADA con la obra EN_CURSO; si no, 409. */
  async bloquear(
    tx: Tx,
    d: {
      tareaId: string;
      incidenciaId: string;
      motivo: string;
      usuarioId: string;
    },
  ): Promise<void> {
    const { tarea, destino } = await validarTransicion(
      tx,
      d.tareaId,
      'BLOQUEAR',
    );
    await tx.bloqueoTarea.create({
      data: {
        tareaId: d.tareaId,
        motivo: d.motivo,
        bloqueadaPor: d.usuarioId,
        bloqueadaEn: this.reloj.ahora(),
        incidenciaId: d.incidenciaId,
      },
    });
    await aplicarTransicion(tx, tarea, destino, {
      usuarioId: d.usuarioId,
      contratistaId: tarea.contratistaPrevistoId,
      motivo: d.motivo,
    });
    await this.auditoria.registrar(
      {
        accion: 'TAREA_BLOQUEADA',
        usuarioId: d.usuarioId,
        entidad: 'tarea',
        entidadId: d.tareaId,
        obraId: tarea.obraId,
        detalle: { motivo: d.motivo, incidenciaId: d.incidenciaId },
      },
      tx,
    );
    await this.outbox.add(tx, {
      topic: EVENTOS_TAREAS.bloqueada,
      key: `tarea-${d.tareaId}`,
      payload: {
        obraId: tarea.obraId,
        tareaId: d.tareaId,
        contratistaId: tarea.contratistaPrevistoId,
        usuarioId: d.usuarioId,
        motivo: d.motivo,
        incidenciaId: d.incidenciaId,
      } satisfies EventoTarea,
    });
  }

  /**
   * 015 CA-4.2 y H6: cierra el bloqueo abierto de esa incidencia y vuelve la
   * tarea a EN_CURSO. Si ya no hay bloqueo abierto o la tarea no está
   * BLOQUEADA (se reasignó o se canceló), devuelve false sin error. Si la
   * obra ya no admite desbloquear (Finalizada, En garantía), cierra el
   * bloqueo (deja de contar horas perdidas) sin mover la tarea y devuelve
   * false: resolver no falla por el estado de la obra (T016 R4).
   */
  async desbloquear(
    tx: Tx,
    d: { incidenciaId: string; usuarioId: string; comentario: string | null },
  ): Promise<boolean> {
    const previo = await tx.bloqueoTarea.findFirst({
      where: { incidenciaId: d.incidenciaId, desbloqueadaEn: null },
      select: { tareaId: true },
    });
    if (!previo) return false;
    // La tarea primero (como la reasignación y la cancelación): después se
    // relee el bloqueo, que esos flujos pudieron cerrar mientras tanto.
    await tx.$executeRaw`SELECT 1 FROM tareas WHERE id = ${previo.tareaId}::uuid FOR UPDATE`;
    const b = await tx.bloqueoTarea.findFirst({
      where: { incidenciaId: d.incidenciaId, desbloqueadaEn: null },
      orderBy: { bloqueadaEn: 'desc' },
    });
    const t = await tx.tarea.findUniqueOrThrow({
      where: { id: previo.tareaId },
      select: { estado: true, obra: { select: { estado: true } } },
    });
    if (!b || t.estado !== 'BLOQUEADA') return false;
    const cerrarBloqueo = () =>
      tx.bloqueoTarea.update({
        where: { id: b.id },
        data: {
          desbloqueadaEn: this.reloj.ahora(),
          desbloqueadaPor: d.usuarioId,
          comentarioDesbloqueo: d.comentario,
        },
      });
    if (!obraPermite(t.obra.estado, 'DESBLOQUEAR')) {
      await cerrarBloqueo();
      return false;
    }
    const { tarea, destino } = await validarTransicion(
      tx,
      b.tareaId,
      'DESBLOQUEAR',
    );
    await cerrarBloqueo();
    await aplicarTransicion(tx, tarea, destino, {
      usuarioId: d.usuarioId,
      contratistaId: tarea.contratistaPrevistoId,
      motivo: d.comentario,
    });
    await this.auditoria.registrar(
      {
        accion: 'TAREA_DESBLOQUEADA',
        usuarioId: d.usuarioId,
        entidad: 'tarea',
        entidadId: b.tareaId,
        obraId: tarea.obraId,
        detalle: { comentario: d.comentario, incidenciaId: d.incidenciaId },
      },
      tx,
    );
    await this.outbox.add(tx, {
      topic: EVENTOS_TAREAS.desbloqueada,
      key: `tarea-${b.tareaId}`,
      payload: {
        obraId: tarea.obraId,
        tareaId: b.tareaId,
        contratistaId: tarea.contratistaPrevistoId,
        usuarioId: d.usuarioId,
        motivo: d.comentario,
        incidenciaId: d.incidenciaId,
      } satisfies EventoTarea,
    });
    return true;
  }
}
