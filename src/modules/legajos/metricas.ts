// Spec 010 (CA-5.1, CA-5.2; plan §4): métricas del contratista compartidas por
// los candidatos de la asignación (007 CA-2.1) y el historial del legajo, así
// los dos muestran los mismos números con las definiciones de la 007 (CA-7.2).
import type { PrismaService } from '../../infraestructura/prisma.service.js';
import {
  pctCorrecciones,
  promedioCalificacion,
} from '../tareas/dominio/metricas.js';

export type MetricasContratista = {
  /** Obras con al menos una tarea suya aprobada. */
  obras: number;
  /** Tareas aprobadas que entregó (cada una tiene su calificación, 007 CA-6.3). */
  tareasRealizadas: number;
  /** Tareas entregadas con al menos un pedido de correcciones / entregadas (007 CA-7.2). */
  pctCorrecciones: string | null;
  /** Días de atraso acumulados (007 CA-7.2). */
  diasAtraso: number;
  /** Promedio de calidad, puntualidad y limpieza: solo la Arquitecta (CA-5.2). */
  calificacion: string | null;
};

type Lector = Pick<PrismaService, 'calificacionContratista' | 'evidenciaTarea'>;

/** Métricas de cada contratista pedido (todos tienen entrada, aunque no tengan historia). */
export async function metricasContratistas(
  prisma: Lector,
  ids: readonly string[],
): Promise<Map<string, MetricasContratista>> {
  const lista = [...new Set(ids)];
  const [calificaciones, entregadas, corregidas] = lista.length
    ? await Promise.all([
        prisma.calificacionContratista.findMany({
          where: { contratistaId: { in: lista } },
          include: { tarea: { select: { obraId: true } } },
        }),
        prisma.evidenciaTarea.findMany({
          where: { contratistaId: { in: lista } },
          select: { contratistaId: true, tareaId: true },
          distinct: ['contratistaId', 'tareaId'],
        }),
        prisma.evidenciaTarea.findMany({
          where: {
            contratistaId: { in: lista },
            revision: { resultado: 'CON_CORRECCIONES' },
          },
          select: { contratistaId: true, tareaId: true },
          distinct: ['contratistaId', 'tareaId'],
        }),
      ])
    : [[], [], []];
  const res = new Map<string, MetricasContratista>();
  for (const id of lista) {
    const cs = calificaciones.filter((x) => x.contratistaId === id);
    res.set(id, {
      obras: new Set(cs.map((c) => c.tarea.obraId)).size,
      tareasRealizadas: cs.length,
      pctCorrecciones: pctCorrecciones(
        entregadas.filter((x) => x.contratistaId === id).length,
        corregidas.filter((x) => x.contratistaId === id).length,
      ),
      diasAtraso: cs.reduce((s, x) => s + x.atrasoDias, 0),
      calificacion: promedioCalificacion(cs),
    });
  }
  return res;
}
