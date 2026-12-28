import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { hoyEnArgentina } from '../../cobros/disparadores/fechas.js';
import { aDia, aDiaONull, aFecha } from '../../cronograma/dias.js';
import type {
  Dia,
  EntregaDeSemana,
  EntregasTareaPort,
} from '../../cronograma/puertos/puertos.js';
import type { MaterialesTareaPort } from '../../tareas/puertos/puertos.js';
import { puedeIniciar } from '../dominio/habilitacion.js';
import { primerDiaDeTrabajo } from '../dominio/restriccion.js';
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

/**
 * ENTREGAS_TAREA (006) con la regla de la 009 CA-5.1: cada tarea no empieza
 * antes del día siguiente a la entrega vigente de sus pedidos, si llega
 * después de la fecha necesaria. También da las entregas de la semana (CA-6.1).
 */
@Injectable()
export class EntregasTareaReal implements EntregasTareaPort {
  constructor(private readonly prisma: PrismaService) {}

  async fechaEntrega(tareaIds: string[]): Promise<Map<string, Dia>> {
    if (tareaIds.length === 0) return new Map();
    const tareas = await this.prisma.tarea.findMany({
      where: { id: { in: tareaIds }, pedidosMaterial: { some: {} } },
      select: {
        id: true,
        estado: true,
        pedidosMaterial: {
          select: {
            estado: true,
            fechaNecesaria: true,
            entregas: {
              orderBy: { entrega: { createdAt: 'asc' } },
              select: {
                faltante: true,
                entrega: {
                  select: { estado: true, fecha: true, recibidaEn: true },
                },
              },
            },
          },
        },
      },
    });
    return primerDiaDeTrabajo(
      tareas.map((t) => ({
        tareaId: t.id,
        estado: t.estado,
        pedidos: t.pedidosMaterial.map((p) => ({
          estado: p.estado,
          fechaNecesaria: aDia(p.fechaNecesaria),
          entregas: p.entregas.map((l) => ({
            estado: l.entrega.estado,
            fecha: aDiaONull(l.entrega.fecha),
            recibidaDia: l.entrega.recibidaEn
              ? aDia(hoyEnArgentina(l.entrega.recibidaEn))
              : null,
            faltante: l.faltante !== null,
          })),
        })),
      })),
    );
  }

  async entregasEntre(desde: Dia, hasta: Dia): Promise<EntregaDeSemana[]> {
    const es = await this.prisma.entregaMaterial.findMany({
      where: {
        fecha: { gte: aFecha(desde), lte: aFecha(hasta) },
        estado: { not: 'CANCELADA' },
        obra: { estado: { notIn: ['CANCELADA', 'CERRADA'] } },
      },
      orderBy: [{ fecha: 'asc' }, { franjaDesde: 'asc' }],
      select: {
        id: true,
        obraId: true,
        obra: { select: { nombre: true } },
        fecha: true,
        franjaDesde: true,
        franjaHasta: true,
        estado: true,
        recibe: true,
        descripcion: true,
        pedidos: { select: { pedido: { select: { material: true } } } },
      },
    });
    return es.map((e) => ({
      entregaId: e.id,
      obraId: e.obraId,
      obra: e.obra.nombre,
      fecha: aDia(e.fecha!),
      desde: e.franjaDesde,
      hasta: e.franjaHasta,
      estado: e.estado as EntregaDeSemana['estado'],
      recibe: e.recibe,
      descripcion:
        e.descripcion ?? e.pedidos.map((l) => l.pedido.material).join(', '),
    }));
  }
}
