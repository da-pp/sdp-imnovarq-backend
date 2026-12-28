import { Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { EVENTOS_OBRAS, type EventoObra } from '../../obras/eventos.js';
import { transicionPedido } from '../dominio/estados.js';
import { cambiarPedido } from '../transiciones.js';

export const MOTIVO_OBRA_CANCELADA = 'Obra cancelada';

/**
 * Plan 009 §6.5: al cancelarse la obra, los pedidos todavía sin comprar
 * (Pedido y Aprobado) pasan a Rechazado con motivo. Lo comprado queda como
 * está: las entregas en tránsito las cancela la Arquitecta si corresponde.
 */
@Injectable()
export class MaterialesObraCancelada {
  constructor(private readonly prisma: PrismaService) {}

  @OnOutboxMessage(EVENTOS_OBRAS.cancelada, { consumer: 'materiales' })
  async alCancelarObra({ obraId }: EventoObra): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const pedidos = await tx.pedidoMaterialTarea.findMany({
        where: { obraId, estado: { in: ['PEDIDO', 'APROBADO'] } },
        select: { id: true, estado: true },
      });
      for (const p of pedidos) {
        const t = transicionPedido('CANCELAR_OBRA', p.estado, 'SISTEMA');
        if (!t.ok) continue;
        await cambiarPedido(tx, p, t.a, {
          usuarioId: null,
          motivo: MOTIVO_OBRA_CANCELADA,
          extra: { motivoRechazo: MOTIVO_OBRA_CANCELADA },
        });
      }
    });
  }
}
