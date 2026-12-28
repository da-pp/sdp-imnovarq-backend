import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  datosPedido,
  eventoPedidosCargados,
} from '../../materiales/pedidos/pedidos.service.js';
import { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoTareas } from '../acceso.js';
import type { AccionTarea } from '../dominio/estados.js';
import { EVENTOS_TAREAS, type EventoTarea } from '../eventos.js';
import type {
  Aceptacion,
  ConMotivo,
  Desbloqueo,
  SoloVersion,
} from '../esquemas.js';
import {
  MATERIALES_TAREA,
  type MaterialesTareaPort,
} from '../puertos/puertos.js';
import { aplicarTransicion, validarTransicion } from '../transiciones.js';

type Tx = Prisma.TransactionClient;
type Tarea = Awaited<ReturnType<typeof validarTransicion>>['tarea'];

/**
 * RF-3, RF-4 y RF-8: respuesta del contratista, inicio y bloqueo manual.
 * Cada acción valida versión y estado dentro de la transacción (Const. IV).
 */
@Injectable()
export class EjecucionTareas {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly acceso: AccesoTareas,
    @Inject(MATERIALES_TAREA) private readonly materiales: MaterialesTareaPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** Transición en una transacción; `hacer` agrega lo propio de cada acción. */
  private async transicion(
    tareaId: string,
    accion: AccionTarea,
    version: number,
    hacer: (
      tx: Tx,
      t: Tarea,
    ) => Promise<{
      evento?: keyof typeof EVENTOS_TAREAS;
      motivo?: string | null;
      extra?: Prisma.TareaUpdateInput;
      contratistaId?: string | null;
      usuarioId: string;
    }>,
  ) {
    const r = await this.prisma.$transaction(async (tx) => {
      const { tarea, destino } = await validarTransicion(
        tx,
        tareaId,
        accion,
        version,
      );
      const h = await hacer(tx, tarea);
      const contratistaId = h.contratistaId ?? tarea.contratistaPrevistoId;
      await aplicarTransicion(tx, tarea, destino, {
        usuarioId: h.usuarioId,
        contratistaId,
        motivo: h.motivo,
        extra: h.extra,
      });
      if (h.evento)
        await this.outbox.add(tx, {
          topic: EVENTOS_TAREAS[h.evento],
          key: `tarea-${tareaId}`,
          payload: {
            obraId: tarea.obraId,
            tareaId,
            contratistaId,
            usuarioId: h.usuarioId,
            motivo: h.motivo ?? null,
          } satisfies EventoTarea,
        });
      return { tareaId, estado: destino, version: tarea.version + 1 };
    });
    this.outbox.notify();
    return r;
  }

  /** La asignación vigente es del contratista que actúa. */
  private async vigente(tx: Tx, t: Tarea, u: UsuarioActual) {
    const a = t.asignacionVigenteId
      ? await tx.asignacionTarea.findUnique({
          where: { id: t.asignacionVigenteId },
        })
      : null;
    if (!a || a.contratistaId !== u.id || a.cerradaEn)
      throw new ErrorNegocio('NO_ENCONTRADO');
    return a;
  }

  /** CA-3.2 y CA-3.5: acepta con pedidos de material o "No necesito materiales". */
  async aceptar(u: UsuarioActual, tareaId: string, pedido: Aceptacion) {
    await this.acceso.delContratista(u, tareaId);
    return this.transicion(
      tareaId,
      'ACEPTAR',
      pedido.version,
      async (tx, t) => {
        const a = await this.vigente(tx, t, u);
        const sinMateriales = 'sinMateriales' in pedido;
        await tx.asignacionTarea.update({
          where: { id: a.id },
          data: {
            respuesta: 'ACEPTADA',
            respondidaEn: this.reloj.ahora(),
            sinMateriales,
          },
        });
        if (!sinMateriales) {
          // 009 RF-1: quedan en Pedido y le llegan a la Arquitecta (CA-1.2).
          const base = {
            asignacionId: a.id,
            tareaId,
            obraId: t.obraId,
            usuarioId: u.id,
          };
          const filas = pedido.pedidos.map((p) => ({
            ...datosPedido(p, base),
            id: p.id ?? randomUUID(),
          }));
          await tx.pedidoMaterialTarea.createMany({ data: filas });
          await eventoPedidosCargados(this.outbox, tx, {
            obraId: t.obraId,
            tareaId,
            pedidoIds: filas.map((f) => f.id),
            usuarioId: u.id,
          });
        }
        return { evento: 'aceptada', usuarioId: u.id };
      },
    );
  }

  /** CA-3.3: rechaza con motivo; la Arquitecta reasigna. */
  async rechazar(u: UsuarioActual, tareaId: string, pedido: ConMotivo) {
    await this.acceso.delContratista(u, tareaId);
    return this.transicion(
      tareaId,
      'RECHAZAR',
      pedido.version,
      async (tx, t) => {
        const a = await this.vigente(tx, t, u);
        await tx.asignacionTarea.update({
          where: { id: a.id },
          data: {
            respuesta: 'RECHAZADA',
            respondidaEn: this.reloj.ahora(),
            motivoRechazo: pedido.motivo,
          },
        });
        return { evento: 'rechazada', motivo: pedido.motivo, usuarioId: u.id };
      },
    );
  }

  /** CA-4.1 y CA-4.2: con la obra en curso y los materiales entregados (009). */
  async iniciar(u: UsuarioActual, tareaId: string, pedido: SoloVersion) {
    await this.acceso.delContratista(u, tareaId);
    return this.transicion(
      tareaId,
      'INICIAR',
      pedido.version,
      async (tx, t) => {
        await this.vigente(tx, t, u);
        // 009 regla 2, dentro de la transacción: no se cruza con una recepción (R1).
        if (!(await this.materiales.entregados(tareaId, tx)))
          throw new ErrorNegocio('MATERIALES_NO_ENTREGADOS');
        return { usuarioId: u.id, extra: { inicioReal: this.reloj.ahora() } };
      },
    );
  }

  /** CA-8.3 y CA-8.4: el contratista (su tarea) o la Arquitecta, con motivo. */
  async bloquear(u: UsuarioActual, tareaId: string, pedido: ConMotivo) {
    await this.acceso.tarea(u, tareaId);
    if (u.perfil !== 'ARQUITECTA' && u.perfil !== 'CONTRATISTA')
      throw new ErrorNegocio('SIN_PERMISO');
    return this.transicion(
      tareaId,
      'BLOQUEAR',
      pedido.version,
      async (tx, t) => {
        if (u.perfil === 'CONTRATISTA') await this.vigente(tx, t, u);
        await tx.bloqueoTarea.create({
          data: {
            tareaId,
            motivo: pedido.motivo,
            bloqueadaPor: u.id,
            bloqueadaEn: this.reloj.ahora(),
          },
        });
        await this.auditoria.registrar(
          {
            accion: 'TAREA_BLOQUEADA',
            usuarioId: u.id,
            entidad: 'tarea',
            entidadId: tareaId,
            obraId: t.obraId,
            detalle: { motivo: pedido.motivo },
          },
          tx,
        );
        return { evento: 'bloqueada', motivo: pedido.motivo, usuarioId: u.id };
      },
    );
  }

  /** CA-8.3: solo la Arquitecta; vuelve a En curso. */
  async desbloquear(u: UsuarioActual, tareaId: string, pedido: Desbloqueo) {
    await this.acceso.deArquitecta(u, tareaId);
    return this.transicion(
      tareaId,
      'DESBLOQUEAR',
      pedido.version,
      async (tx, t) => {
        const b = await tx.bloqueoTarea.findFirst({
          where: { tareaId, desbloqueadaEn: null },
          orderBy: { bloqueadaEn: 'desc' },
        });
        if (b)
          await tx.bloqueoTarea.update({
            where: { id: b.id },
            data: {
              desbloqueadaEn: this.reloj.ahora(),
              desbloqueadaPor: u.id,
              comentarioDesbloqueo: pedido.comentario ?? null,
            },
          });
        await this.auditoria.registrar(
          {
            accion: 'TAREA_DESBLOQUEADA',
            usuarioId: u.id,
            entidad: 'tarea',
            entidadId: tareaId,
            obraId: t.obraId,
            detalle: { comentario: pedido.comentario ?? null },
          },
          tx,
        );
        return {
          evento: 'desbloqueada',
          motivo: pedido.comentario ?? null,
          usuarioId: u.id,
        };
      },
    );
  }
}
