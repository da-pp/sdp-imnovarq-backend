import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { aDia, aDiaONull, aFecha } from '../../cronograma/dias.js';
import type {
  Dia,
  EntregaEncargoDeSemana,
  EntregasEncargoPort,
  HitoEntregaEncargo,
} from '../../cronograma/puertos/puertos.js';
import {
  fechaVigente,
  primerDiaInstalacion,
  primerHabil,
} from '../dominio/restriccion.js';
import { tareasDeInstalacion } from '../instalaciones.js';

const SELECT_ENCARGO = {
  id: true,
  presupuestoId: true,
  titulo: true,
  estado: true,
  fechaEntrega: true,
  entregadoDia: true,
} as const;

type FilaEncargo = {
  id: string;
  presupuestoId: string;
  titulo: string;
  estado: 'EN_FABRICACION' | 'ENTREGADO';
  fechaEntrega: Date | null;
  entregadoDia: Date | null;
};

/** Estados en que el cronograma se recalcula (006 ESTADOS_EDITABLES, copiado). */
const RECALCULABLES = ['PENDIENTE_DE_INICIO', 'EN_CURSO'];

const paraRestriccion = (e: FilaEncargo, tareaIds: readonly string[]) => ({
  estado: e.estado,
  fechaEntrega: aDiaONull(e.fechaEntrega),
  entregadoDia: aDiaONull(e.entregadoDia),
  tareaIds,
});

/**
 * ENTREGAS_ENCARGO (spec 014, plan §6.6 y §6.7) para el cronograma: la
 * restricción de la instalación (CA-3.3), los hitos de entrega del Gantt y de
 * la línea de tiempo (CA-2.2) y las entregas de la semana (CA-3.2). Lee fuera
 * de la transacción del recálculo, como ENTREGAS_TAREA de la 009.
 */
@Injectable()
export class EntregasEncargoReal implements EntregasEncargoPort {
  constructor(private readonly prisma: PrismaService) {}

  async primerDia(tareaIds: string[]): Promise<Map<string, Dia>> {
    if (tareaIds.length === 0) return new Map();
    const tareas = await this.prisma.tarea.findMany({
      where: {
        id: { in: tareaIds },
        OR: [
          { partida: { estado: 'ACEPTADA' } },
          { instalacionEncargo: { isNot: null } },
        ],
      },
      select: {
        id: true,
        estado: true,
        inicio: true,
        obra: { select: { estado: true } },
        partida: { select: { presupuestoId: true } },
        instalacionEncargo: { select: { encargoId: true } },
      },
    });
    if (tareas.length === 0) return new Map();
    const encargos = await this.prisma.encargo.findMany({
      where: {
        OR: [
          {
            presupuestoId: {
              in: tareas.flatMap((t) =>
                t.partida ? [t.partida.presupuestoId] : [],
              ),
            },
          },
          {
            id: {
              in: tareas.flatMap((t) =>
                t.instalacionEncargo ? [t.instalacionEncargo.encargoId] : [],
              ),
            },
          },
        ],
      },
      select: SELECT_ENCARGO,
    });
    const crudo = primerDiaInstalacion(
      tareas.map((t) => ({ tareaId: t.id, estado: t.estado })),
      encargos.map((e) =>
        paraRestriccion(
          e,
          tareas
            .filter(
              (t) =>
                t.partida?.presupuestoId === e.presupuestoId ||
                t.instalacionEncargo?.encargoId === e.id,
            )
            .map((t) => t.id),
        ),
      ),
    );
    if (crudo.size === 0) return crudo;
    // El día de instalación es hábil: lunes a viernes sin feriados (entrega el
    // viernes, se instala el lunes; plan §7 CA-3.3).
    const desde = [...crudo.values()].sort()[0];
    const feriados = new Set(
      (
        await this.prisma.feriado.findMany({
          where: { fecha: { gte: aFecha(desde) } },
          select: { fecha: true },
        })
      ).map((f) => aDia(f.fecha)),
    );
    const porId = new Map(tareas.map((t) => [t.id, t]));
    const r = new Map<string, Dia>();
    for (const [id, d] of crudo) {
      const t = porId.get(id)!;
      const dia = primerHabil(d, feriados);
      // Con la obra suspendida (o cerrada) el plan queda congelado (006 N-026):
      // una entrega reprogramada no corre la tarea más allá de su inicio guardado.
      const congelado =
        !RECALCULABLES.includes(t.obra.estado) && t.inicio
          ? aDia(t.inicio)
          : null;
      r.set(id, congelado && congelado < dia ? congelado : dia);
    }
    return r;
  }

  async hitos(obraId: string): Promise<HitoEntregaEncargo[]> {
    const es = await this.prisma.encargo.findMany({
      where: { obraId },
      select: SELECT_ENCARGO,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const tareas = await tareasDeInstalacion(this.prisma, es);
    return es.flatMap((e) => {
      const fecha = fechaVigente(paraRestriccion(e, []));
      return fecha
        ? [
            {
              encargoId: e.id,
              titulo: e.titulo,
              fecha,
              entregado: e.estado === 'ENTREGADO',
              tareaIds: tareas.get(e.id) ?? [],
            },
          ]
        : [];
    });
  }

  async restringeCronograma(encargoId: string): Promise<boolean> {
    const e = await this.prisma.encargo.findUnique({
      where: { id: encargoId },
      select: {
        ...SELECT_ENCARGO,
        obra: { select: { cronograma: { select: { obraId: true } } } },
      },
    });
    if (!e?.obra.cronograma || !fechaVigente(paraRestriccion(e, [])))
      return false;
    const tareas = await tareasDeInstalacion(this.prisma, [e]);
    return (tareas.get(e.id)?.length ?? 0) > 0;
  }

  async entregasEntre(
    desde: Dia,
    hasta: Dia,
  ): Promise<EntregaEncargoDeSemana[]> {
    const rango = { gte: aFecha(desde), lte: aFecha(hasta) };
    const es = await this.prisma.encargo.findMany({
      where: {
        obra: { estado: { notIn: ['CANCELADA', 'CERRADA'] } },
        OR: [
          { estado: 'EN_FABRICACION', fechaEntrega: rango },
          { estado: 'ENTREGADO', entregadoDia: rango },
        ],
      },
      select: {
        ...SELECT_ENCARGO,
        obraId: true,
        franjaDesde: true,
        franjaHasta: true,
        obra: { select: { nombre: true } },
      },
    });
    return es
      .map((e) => ({
        encargoId: e.id,
        obraId: e.obraId,
        obra: e.obra.nombre,
        titulo: e.titulo,
        fecha: aDia(
          (e.estado === 'ENTREGADO' ? e.entregadoDia : e.fechaEntrega)!,
        ),
        desde: e.franjaDesde,
        hasta: e.franjaHasta,
        entregado: e.estado === 'ENTREGADO',
      }))
      .sort(
        (x, y) =>
          x.fecha.localeCompare(y.fecha) ||
          (x.desde ?? '').localeCompare(y.desde ?? ''),
      );
  }
}
