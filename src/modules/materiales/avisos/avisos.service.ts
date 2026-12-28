import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import {
  type Mensaje,
  NOTIFICADOR,
  type NotificadorPort,
} from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import {
  EVENTOS_MATERIALES,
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
}
