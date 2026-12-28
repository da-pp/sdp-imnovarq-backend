import { Inject, Injectable } from '@nestjs/common';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { hoyEnArgentina } from '../../cobros/disparadores/fechas.js';
import {
  HABILITACION_CONTRATISTA,
  type HabilitacionContratistaPort,
} from '../../tareas/puertos/puertos.js';
import { aDia, aDiaONull } from '../dias.js';
import type { Calculo } from '../cambios/cambios.service.js';
import { diasHabilesEntre } from '../motor/dias-habiles.js';
import {
  EJECUCION_TAREAS,
  ENTREGAS_ENCARGO,
  type EjecucionTareasPort,
  type EntregasEncargoPort,
} from '../puertos/puertos.js';

type Tx = Prisma.TransactionClient;

type Instantanea = {
  tareas?: { id: string; inicio: string | null; fin: string | null }[];
};

/** CA-1.8: hay tareas y todas tienen duración e inicio. */
export const estaArmado = (
  tareas: { duracionHoras: unknown; inicio: Date | string | null }[],
) =>
  tareas.length > 0 &&
  tareas.every((t) => t.duracionHoras !== null && t.inicio !== null);

/**
 * RF-6: el Gantt de la Arquitecta. Se arma con el cálculo recién hecho (la
 * ruta crítica, lo que empujó a cada tarea y los conflictos no se guardan).
 */
@Injectable()
export class VistaGantt {
  constructor(
    @Inject(EJECUCION_TAREAS) private readonly ejecucion: EjecucionTareasPort,
    @Inject(HABILITACION_CONTRATISTA)
    private readonly habilitacion: HabilitacionContratistaPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    @Inject(ENTREGAS_ENCARGO) private readonly encargos: EntregasEncargoPort,
  ) {}

  async armar(tx: Tx, { estado, resultado }: Calculo) {
    const obraId = estado.obraId;
    const cron = await tx.cronograma.findUniqueOrThrow({ where: { obraId } });
    const etapas = await tx.etapa.findMany({
      where: { obraId },
      orderBy: [{ orden: 'asc' }, { id: 'asc' }],
    });
    const tareas = await tx.tarea.findMany({
      where: { obraId },
      orderBy: [{ orden: 'asc' }, { id: 'asc' }],
      include: {
        contratistaPrevisto: {
          select: { id: true, nombre: true, apellido: true },
        },
        items: { select: { itemPresupuestoId: true } },
      },
    });
    const hitos = await tx.hito.findMany({ where: { obraId } });
    const base = await tx.lineaBase.findFirst({
      where: { obraId },
      orderBy: { numero: 'desc' },
    });
    const ids = tareas.map((t) => t.id);
    // 010 CA-1.5: habilitación de hoy de cada contratista (aviso "Legajo incompleto").
    const contratistaIds = [
      ...new Set(
        tareas.flatMap((t) =>
          t.contratistaPrevisto ? [t.contratistaPrevisto.id] : [],
        ),
      ),
    ];
    const [estados, reales, habilitaciones, entregasEncargo] =
      await Promise.all([
        this.ejecucion.estados(ids),
        this.ejecucion.fechasReales(ids),
        this.habilitacion.habilitados(
          contratistaIds,
          aDia(hoyEnArgentina(this.reloj.ahora())),
        ),
        // 014 CA-2.2, CA-3.3: hitos de entrega de los encargos con fecha.
        this.encargos.hitos(obraId),
      ]);
    const habilitacionDe = (id: string) => {
      const h = habilitaciones.get(id);
      return {
        habilitado: h?.ok ?? false,
        motivo: !h ? 'LEGAJO_INCOMPLETO' : h.ok ? null : h.motivo,
      } as const;
    };
    const calc = new Map(resultado.tareas.map((t) => [t.id, t]));
    const critica = new Set(resultado.rutaCritica);
    const hitoDe = new Map(
      hitos.flatMap((h) => [[h.tareaId ?? h.etapaId ?? '', h] as const]),
    );
    const enBase = new Map(
      ((base?.snapshot as Instantanea | null)?.tareas ?? []).map((t) => [
        t.id,
        t,
      ]),
    );
    const cal = estado.calendario;
    const desvio = (baseFin: string | null | undefined, fin: string | null) =>
      baseFin && fin ? diasHabilesEntre(baseFin, fin, cal) : null;
    const hito = (id: string) => {
      const h = hitoDe.get(id);
      return h
        ? {
            id: h.id,
            nombre: h.nombre,
            cuotaId: h.cuotaId,
            aprobadoEn: h.aprobadoEn?.toISOString() ?? null,
          }
        : null;
    };

    const vistaTareas = tareas.map((t) => {
      const c = calc.get(t.id);
      return {
        id: t.id,
        titulo: t.titulo,
        etapaId: t.etapaId,
        rubroId: t.rubroId,
        ambiente: t.ambiente,
        orden: t.orden,
        duracionHoras: t.duracionHoras?.toFixed(2) ?? null,
        duracionCalculada: t.duracionCalculada?.toFixed(2) ?? null,
        modalidad: t.modalidad,
        ruidosa: t.ruidosa,
        contratista: t.contratistaPrevisto
          ? {
              id: t.contratistaPrevisto.id,
              nombre:
                `${t.contratistaPrevisto.nombre} ${t.contratistaPrevisto.apellido}`.trim(),
              ...habilitacionDe(t.contratistaPrevisto.id),
            }
          : null,
        noAntesDe: aDiaONull(t.noAntesDe),
        inicio: c?.inicio ?? null,
        fin: c?.fin ?? null,
        turnos: c?.turnos ?? [],
        desplazadaPor: c?.desplazadaPor ?? null,
        critica: critica.has(t.id),
        estado: estados.get(t.id) ?? null,
        inicioReal: reales.get(t.id)?.inicio ?? null,
        aprobadaEn: reales.get(t.id)?.fin ?? null,
        montoContratista: t.montoContratista?.toFixed(2) ?? null,
        montoEditado: t.montoEditado,
        itemIds: t.items.map((i) => i.itemPresupuestoId),
        hito: hito(t.id),
        desvioDias: desvio(enBase.get(t.id)?.fin, c?.fin ?? null),
        desvioRealDias: desvio(
          enBase.get(t.id)?.fin ?? c?.fin,
          reales.get(t.id)?.fin ?? null,
        ),
      };
    });
    const vistaEtapas = etapas.map((e) => {
      const suyas = vistaTareas.filter((t) => t.etapaId === e.id);
      const inicios = suyas.map((t) => t.inicio).filter(Boolean) as string[];
      const fines = suyas.map((t) => t.fin).filter(Boolean) as string[];
      return {
        id: e.id,
        nombre: e.nombre,
        orden: e.orden,
        inicio:
          aDiaONull(e.inicioManual) ??
          (inicios.length ? inicios.sort()[0] : null),
        fin:
          aDiaONull(e.finManual) ??
          (fines.length ? (fines.sort().at(-1) ?? null) : null),
        manual: Boolean(e.inicioManual || e.finManual),
        hito: hito(e.id),
      };
    });
    return {
      obraId,
      version: cron.version,
      inicioPrevisto: estado.ancla,
      fin: resultado.fin,
      armado: estaArmado(
        tareas.map((t) => ({
          duracionHoras: t.duracionHoras,
          inicio: calc.get(t.id)?.inicio ?? null,
        })),
      ),
      etapas: vistaEtapas,
      tareas: vistaTareas,
      dependencias: estado.dependencias,
      rutaCritica: resultado.rutaCritica,
      conflictos: resultado.conflictos,
      lineaBase: base
        ? {
            numero: base.numero,
            tipo: base.tipo,
            fecha: base.fecha.toISOString(),
            finEstimado: aDiaONull(base.finEstimado),
            desvioDias: desvio(aDiaONull(base.finEstimado), resultado.fin),
          }
        : null,
      entregasEncargo,
    };
  }
}
