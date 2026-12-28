import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import {
  type Mensaje,
  NOTIFICADOR,
  type NotificadorPort,
} from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { aDiaONull } from '../../cronograma/dias.js';
import {
  EVENTOS_MATERIALES,
  type EventoEntrega,
  type EventoPedidoRechazado,
  type EventoPedidosCargados,
} from '../eventos.js';
import { nombreDe } from '../vistas.js';

type Para = { email: string; nombre: string };

/**
 * Avisos de la 009 (plan §6.5, regla 6): consumidor `materiales-avisos` de
 * cada tópico `materiales.*`. Solo email hasta la 018. Ningún aviso al
 * contratista ni al cliente lleva montos.
 */
@Injectable()
export class AvisosMateriales {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  private arquitecta(): Promise<Para | null> {
    return this.prisma.usuario.findFirst({
      where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
      select: { email: true, nombre: true },
    });
  }

  private async usuario(id: string): Promise<Para | null> {
    const u = await this.prisma.usuario.findUnique({
      where: { id },
      select: { email: true, nombre: true, apellido: true, estado: true },
    });
    return u?.estado === 'ACTIVA'
      ? { email: u.email, nombre: nombreDe(u) }
      : null;
  }

  private async enviar(
    para: Para | null,
    m: Omit<Mensaje, 'para' | 'datos'> & { datos: Record<string, unknown> },
  ) {
    if (!para) return;
    await this.notificador.enviar({
      ...m,
      para: para.email,
      datos: { ...m.datos, destinatario: para.nombre },
    });
  }

  @OnOutboxMessage(EVENTOS_MATERIALES.pedidosCargados, {
    consumer: 'materiales-avisos',
  })
  async alCargarPedidos(e: EventoPedidosCargados): Promise<void> {
    const t = await this.prisma.tarea.findUniqueOrThrow({
      where: { id: e.tareaId },
      select: { titulo: true, obra: { select: { id: true, nombre: true } } },
    });
    await this.enviar(await this.arquitecta(), {
      tipo: 'PEDIDOS_MATERIAL_NUEVOS',
      datos: {
        obra: t.obra.nombre,
        obraId: t.obra.id,
        tarea: t.titulo,
        tareaId: e.tareaId,
        cantidad: e.pedidoIds.length,
      },
    });
  }

  @OnOutboxMessage(EVENTOS_MATERIALES.pedidoRechazado, {
    consumer: 'materiales-avisos',
  })
  async alRechazarPedido(e: EventoPedidoRechazado): Promise<void> {
    const p = await this.prisma.pedidoMaterialTarea.findUniqueOrThrow({
      where: { id: e.pedidoId },
      select: {
        material: true,
        cargadoPor: true,
        obra: { select: { id: true, nombre: true } },
      },
    });
    await this.enviar(await this.usuario(p.cargadoPor), {
      tipo: 'PEDIDO_MATERIAL_RECHAZADO',
      datos: {
        obra: p.obra.nombre,
        obraId: p.obra.id,
        material: p.material,
        motivo: e.motivo,
        tareaId: e.tareaId,
      },
    });
  }

  /** Usuarios que se enteran de una entrega: quien recibe y los contratistas de sus pedidos (CA-3.2). */
  private async interesados(entregaId: string) {
    const e = await this.prisma.entregaMaterial.findUniqueOrThrow({
      where: { id: entregaId },
      include: {
        obra: { select: { id: true, nombre: true } },
        pedidos: {
          select: {
            pedido: {
              select: { material: true, cargadoPor: true, tareaId: true },
            },
          },
        },
      },
    });
    const ids = new Map<string, string>();
    for (const l of e.pedidos)
      ids.set(l.pedido.cargadoPor, `/mis-tareas/${l.pedido.tareaId}`);
    if (e.receptorUsuarioId && !ids.has(e.receptorUsuarioId)) {
      const r = await this.prisma.usuario.findUnique({
        where: { id: e.receptorUsuarioId },
        select: { perfil: true },
      });
      ids.set(
        e.receptorUsuarioId,
        r?.perfil === 'CLIENTE' || r?.perfil === 'CONTACTO'
          ? '/mi-obra/entregas'
          : r?.perfil === 'ARQUITECTA'
            ? `/obras/${e.obraId}/materiales`
            : '/mis-tareas',
      );
    }
    const datos = {
      obra: e.obra.nombre,
      obraId: e.obra.id,
      fecha: aDiaONull(e.fecha),
      desde: e.franjaDesde,
      hasta: e.franjaHasta,
      descripcion:
        e.descripcion ?? e.pedidos.map((l) => l.pedido.material).join(', '),
    };
    return { e, ids, datos };
  }

  private async avisarEntrega(
    entregaId: string,
    tipo: 'ENTREGA_PROGRAMADA' | 'ENTREGA_REPROGRAMADA',
  ) {
    const { e, ids, datos } = await this.interesados(entregaId);
    if (!e.fecha) return;
    for (const [id, url] of ids)
      await this.enviar(await this.usuario(id), {
        tipo,
        datos: { ...datos, url },
      });
  }

  @OnOutboxMessage(EVENTOS_MATERIALES.entregaProgramada, {
    consumer: 'materiales-avisos',
  })
  alProgramar(e: EventoEntrega): Promise<void> {
    return this.avisarEntrega(e.entregaId, 'ENTREGA_PROGRAMADA');
  }

  @OnOutboxMessage(EVENTOS_MATERIALES.entregaReprogramada, {
    consumer: 'materiales-avisos',
  })
  alReprogramar(e: EventoEntrega): Promise<void> {
    return this.avisarEntrega(e.entregaId, 'ENTREGA_REPROGRAMADA');
  }

  /** CA-4.3: una entrega con faltantes le avisa a la Arquitecta. */
  @OnOutboxMessage(EVENTOS_MATERIALES.entregaRecibida, {
    consumer: 'materiales-avisos',
  })
  async alRecibir(ev: EventoEntrega): Promise<void> {
    const e = await this.prisma.entregaMaterial.findUniqueOrThrow({
      where: { id: ev.entregaId },
      include: {
        obra: { select: { id: true, nombre: true } },
        pedidos: {
          where: { faltante: { not: null } },
          select: { faltante: true, pedido: { select: { material: true } } },
        },
      },
    });
    if (e.estado !== 'CON_FALTANTES') return;
    await this.enviar(await this.arquitecta(), {
      tipo: 'ENTREGA_CON_FALTANTES',
      datos: {
        obra: e.obra.nombre,
        obraId: e.obra.id,
        faltantes:
          e.faltantesDetalle ??
          e.pedidos
            .map((l) => `${l.pedido.material}: ${l.faltante}`)
            .join('; '),
      },
    });
  }

  /** H5: avisa a quien recibe y a los contratistas de los pedidos. */
  @OnOutboxMessage(EVENTOS_MATERIALES.entregaCancelada, {
    consumer: 'materiales-avisos',
  })
  async alCancelar(ev: EventoEntrega): Promise<void> {
    const { e, ids, datos } = await this.interesados(ev.entregaId);
    if (ev.usuarioId) ids.delete(ev.usuarioId);
    for (const [id, url] of ids)
      await this.enviar(await this.usuario(id), {
        tipo: 'ENTREGA_CANCELADA',
        datos: { ...datos, motivo: e.motivoCancelacion ?? '', url },
      });
  }

  /** CA-7.2: la compra directa del cliente le llega a la Arquitecta. */
  @OnOutboxMessage(EVENTOS_MATERIALES.compraDirectaRegistrada, {
    consumer: 'materiales-avisos',
  })
  async alCompraDirecta(ev: EventoEntrega): Promise<void> {
    const { e, datos } = await this.interesados(ev.entregaId);
    await this.enviar(await this.arquitecta(), {
      tipo: 'COMPRA_DIRECTA_REGISTRADA',
      datos: { ...datos, proveedor: e.proveedor ?? '' },
    });
  }
}
