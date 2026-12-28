import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import {
  NOTIFICADOR,
  type NotificadorPort,
  type TipoMensaje,
} from '../../../common/puertos.js';
import type { AccionIncidencia } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { avisoPorCriticidad } from '../dominio/reglas.js';
import { EVENTOS_INCIDENCIAS, type EventoIncidencia } from '../eventos.js';

const CONSUMIDOR = { consumer: 'incidencias-avisos' } as const;

type Destinatario = { usuarioId: string | null; email: string; nombre: string };

const SELECT_INCIDENCIA = {
  id: true,
  tipo: true,
  descripcion: true,
  deCliente: true,
  obra: {
    select: {
      id: true,
      nombre: true,
      estado: true,
      cliente: {
        select: {
          nombre: true,
          email: true,
          usuario: {
            select: {
              id: true,
              email: true,
              nombre: true,
              // El titular puede apagar los avisos de su obra (001 CA-7.4).
              preferencias: {
                where: { tipo: 'AVANCES_OBRA' },
                select: { email: true },
              },
            },
          },
        },
      },
    },
  },
  responsable: { select: { id: true, email: true, nombre: true } },
} as const;

/**
 * Consumidor `incidencias-avisos` (plan 015 §6.7, H12), solo email hasta la
 * 018: Crítica y Alta a cada Arquitecta activa (la Crítica con la obra En
 * curso lleva el enlace para suspender en un paso, H13); asignar y reabrir al
 * responsable; resolver a la Arquitecta; cerrar un reclamo del cliente al
 * titular con el comentario visible. Media y Baja no mandan email (CA-2.3).
 * Quien hizo la acción no recibe su propio aviso. Nunca lanza: una
 * incidencia que ya no existe, un destinatario sin email o un fallo del envío
 * se registran con un warn (no traban el outbox).
 */
@Injectable()
export class AvisosIncidencias {
  private readonly logger = new Logger(AvisosIncidencias.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  private incidencia(id: string) {
    return this.prisma.incidencia.findUnique({
      where: { id },
      select: SELECT_INCIDENCIA,
    });
  }

  /** El último comentario de una acción del historial (H11), del responsable si viene. */
  private async ultimoEvento(
    incidenciaId: string,
    accion: AccionIncidencia,
    responsableId?: string | null,
  ) {
    return this.prisma.eventoIncidencia.findFirst({
      where: { incidenciaId, accion, ...(responsableId && { responsableId }) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { comentario: true, comentarioVisible: true },
    });
  }

  private async arquitectas(): Promise<Destinatario[]> {
    const us = await this.prisma.usuario.findMany({
      where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
      select: { id: true, email: true, nombre: true },
    });
    return us.map((u) => ({
      usuarioId: u.id,
      email: u.email,
      nombre: u.nombre,
    }));
  }

  /** Un email por destinatario (sin repetir ni autoaviso). */
  private async enviar(
    tipo: TipoMensaje,
    para: Destinatario[],
    actorId: string,
    datos: Record<string, unknown>,
  ) {
    const vistos = new Set<string>();
    for (const d of para) {
      if (d.usuarioId === actorId || !d.email || vistos.has(d.email)) continue;
      vistos.add(d.email);
      await this.notificador.enviar({
        tipo,
        para: d.email,
        datos: { ...datos, destinatario: d.nombre },
      });
    }
  }

  /** Corre el aviso sin lanzar nunca (plan §10). */
  private async seguro(
    evento: string,
    e: EventoIncidencia,
    hacer: () => Promise<void>,
  ) {
    try {
      await hacer();
    } catch (err) {
      this.logger.warn(
        `Aviso ${evento} de la incidencia ${e.incidenciaId} sin enviar: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private base(
    i: NonNullable<Awaited<ReturnType<AvisosIncidencias['incidencia']>>>,
  ) {
    return {
      incidenciaId: i.id,
      obraId: i.obra.id,
      obra: i.obra.nombre,
      tipo: i.tipo,
      descripcion: i.descripcion,
    };
  }

  /**
   * El responsable del evento (`responsableId`), no el de la fila al
   * consumir: con dos reasignaciones seguidas cada asignado recibe el suyo
   * (T016 R3). Sin `responsableId` (mensajes viejos), el de la fila.
   */
  private async responsable(
    i: NonNullable<Awaited<ReturnType<AvisosIncidencias['incidencia']>>>,
    e: EventoIncidencia,
  ): Promise<Destinatario[]> {
    const r = e.responsableId
      ? await this.prisma.usuario.findUnique({
          where: { id: e.responsableId },
          select: { id: true, email: true, nombre: true },
        })
      : i.responsable;
    return r ? [{ usuarioId: r.id, email: r.email, nombre: r.nombre }] : [];
  }

  /**
   * CA-2.1, CA-2.2 y H13: Crítica y Alta a cada Arquitecta activa; la Crítica
   * con la obra En curso suma el enlace para suspender. Media y Baja, sin
   * email (quedan en la bandeja). Sin franja de silencio (regla 6).
   */
  @OnOutboxMessage(EVENTOS_INCIDENCIAS.abierta, CONSUMIDOR)
  alAbrir(e: EventoIncidencia): Promise<void> {
    return this.seguro('abierta', e, async () => {
      if (avisoPorCriticidad(e.criticidad) !== 'INMEDIATO') return;
      const i = await this.incidencia(e.incidenciaId);
      if (!i) return;
      const critica = e.criticidad === 'CRITICA';
      await this.enviar(
        critica ? 'INCIDENCIA_CRITICA' : 'INCIDENCIA_ALTA',
        await this.arquitectas(),
        e.usuarioId,
        {
          ...this.base(i),
          ...(critica && { suspender: i.obra.estado === 'EN_CURSO' }),
        },
      );
    });
  }

  /** CA-3.1 y H8: INCIDENCIA_ASIGNADA al responsable (también al reasignar). */
  @OnOutboxMessage(EVENTOS_INCIDENCIAS.asignada, CONSUMIDOR)
  alAsignar(e: EventoIncidencia): Promise<void> {
    return this.seguro('asignada', e, async () => {
      const i = await this.incidencia(e.incidenciaId);
      if (!i) return;
      const ev = await this.ultimoEvento(i.id, 'ASIGNAR', e.responsableId);
      await this.enviar(
        'INCIDENCIA_ASIGNADA',
        await this.responsable(i, e),
        e.usuarioId,
        {
          ...this.base(i),
          comentario: ev?.comentario ?? null,
        },
      );
    });
  }

  /** CA-3.2: INCIDENCIA_RESUELTA a la Arquitecta para que la revise y la cierre. */
  @OnOutboxMessage(EVENTOS_INCIDENCIAS.resuelta, CONSUMIDOR)
  alResolver(e: EventoIncidencia): Promise<void> {
    return this.seguro('resuelta', e, async () => {
      const i = await this.incidencia(e.incidenciaId);
      if (!i) return;
      const ev = await this.ultimoEvento(i.id, 'RESOLVER');
      await this.enviar(
        'INCIDENCIA_RESUELTA',
        await this.arquitectas(),
        e.usuarioId,
        {
          ...this.base(i),
          responsable: i.responsable?.nombre ?? '',
          comentario: ev?.comentario ?? '',
        },
      );
    });
  }

  /** CA-3.3: INCIDENCIA_REABIERTA al mismo responsable, con el motivo. */
  @OnOutboxMessage(EVENTOS_INCIDENCIAS.reabierta, CONSUMIDOR)
  alReabrir(e: EventoIncidencia): Promise<void> {
    return this.seguro('reabierta', e, async () => {
      const i = await this.incidencia(e.incidenciaId);
      if (!i) return;
      const ev = await this.ultimoEvento(i.id, 'REABRIR');
      await this.enviar(
        'INCIDENCIA_REABIERTA',
        await this.responsable(i, e),
        e.usuarioId,
        {
          ...this.base(i),
          motivo: ev?.comentario ?? '',
        },
      );
    });
  }

  /**
   * H11 y H12: RECLAMO_CERRADO al titular, solo en un reclamo del cliente y
   * si no apagó los avisos de su obra; con el comentario de cierre si la
   * Arquitecta lo marcó visible (CA-6.5: nada interno).
   */
  @OnOutboxMessage(EVENTOS_INCIDENCIAS.cerrada, CONSUMIDOR)
  alCerrar(e: EventoIncidencia): Promise<void> {
    return this.seguro('cerrada', e, async () => {
      const i = await this.incidencia(e.incidenciaId);
      if (!i?.deCliente) return;
      const c = i.obra.cliente;
      if (c.usuario?.preferencias[0]?.email === false) return;
      const email = c.usuario?.email ?? c.email;
      if (!email) return;
      const ev = await this.ultimoEvento(i.id, 'CERRAR');
      await this.enviar(
        'RECLAMO_CERRADO',
        [
          {
            usuarioId: c.usuario?.id ?? null,
            email,
            nombre: c.usuario?.nombre ?? c.nombre,
          },
        ],
        e.usuarioId,
        {
          incidenciaId: i.id,
          obraId: i.obra.id,
          obra: i.obra.nombre,
          descripcion: i.descripcion,
          comentario: ev?.comentarioVisible ? ev.comentario : null,
        },
      );
    });
  }
}
