import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { MaterialesTareaPort } from '../../tareas/puertos/puertos.js';
import { puedeIniciar } from '../dominio/habilitacion.js';
import type { Tx } from '../transiciones.js';

/**
 * MATERIALES_TAREA (007 CA-4.1) con la regla 2 de la 009: todos los pedidos
 * no rechazados entregados, o "Puede iniciar igual" sobre la entrega con
 * faltantes. Sin pedidos no se exige nada.
 */
@Injectable()
export class MaterialesTareaReal implements MaterialesTareaPort {
  constructor(private readonly prisma: PrismaService) {}

  async entregados(tareaId: string, tx?: Tx): Promise<boolean> {
    const db = tx ?? this.prisma;
    const [pedidos, habilitaciones] = await Promise.all([
      db.pedidoMaterialTarea.findMany({
        where: { tareaId },
        select: {
          id: true,
          estado: true,
          entregas: {
            select: {
              entregaId: true,
              faltante: true,
              entrega: { select: { estado: true } },
            },
          },
        },
      }),
      db.habilitacionInicioTarea.findMany({
        where: { tareaId },
        select: { entregaId: true },
      }),
    ]);
    return puedeIniciar(
      pedidos.map((p) => ({
        id: p.id,
        estado: p.estado,
        entregas: p.entregas.map((l) => ({
          entregaId: l.entregaId,
          estado: l.entrega.estado,
          faltante: l.faltante !== null,
        })),
      })),
      new Set(habilitaciones.map((h) => h.entregaId)),
    ).ok;
  }
}
