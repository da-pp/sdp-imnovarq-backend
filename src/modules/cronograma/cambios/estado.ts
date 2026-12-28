import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { Calendario, Dia, Franja } from '../motor/calendario.js';
import type {
  Dependencia,
  OcupacionAjena,
  TareaEntrada,
} from '../motor/programar.js';
import { aDia, aDiaONull } from '../dias.js';
import {
  ENTREGAS_ENCARGO,
  ENTREGAS_TAREA,
  type EntregasEncargoPort,
  type EntregasTareaPort,
} from '../puertos/puertos.js';

type Tx = Prisma.TransactionClient;

/** Lo que el motor necesita de una obra, leído en la transacción. */
export type EstadoCronograma = {
  obraId: string;
  version: number;
  ancla: Dia;
  calendario: Calendario;
  tareas: TareaEntrada[];
  dependencias: Dependencia[];
  ocupacionAjena: OcupacionAjena[];
};

/**
 * Tramos suspendidos (005): de cada paso a SUSPENDIDA hasta la reanudación,
 * sin obra. El de una suspensión en curso llega hasta el día de hoy.
 */
export function tramosSuspendidos(
  cambios: { a: string; fecha: Date }[],
  hoy: Dia,
): { desde: Dia; hasta: Dia }[] {
  const tramos: { desde: Dia; hasta: Dia }[] = [];
  let desde: Dia | null = null;
  for (const c of [...cambios].sort((x, y) => +x.fecha - +y.fecha)) {
    if (c.a === 'SUSPENDIDA') desde = aDia(c.fecha);
    else if (desde) {
      // Se reanuda ese día: el tramo bloqueado termina el día anterior.
      const fin = new Date(`${aDia(c.fecha)}T00:00:00Z`);
      fin.setUTCDate(fin.getUTCDate() - 1);
      if (aDia(fin) >= desde) tramos.push({ desde, hasta: aDia(fin) });
      desde = null;
    }
  }
  if (desde) tramos.push({ desde, hasta: hoy });
  return tramos;
}

@Injectable()
export class LectorCronograma {
  constructor(
    @Inject(ENTREGAS_TAREA) private readonly entregas: EntregasTareaPort,
    @Inject(ENTREGAS_ENCARGO) private readonly encargos: EntregasEncargoPort,
  ) {}

  /**
   * Arma la entrada del motor. `cambiosTareas` permite simular sin escribir
   * (las ediciones ya se aplicaron en la transacción).
   */
  async leer(tx: Tx, obraId: string, hoy: Dia): Promise<EstadoCronograma> {
    const cron = await tx.cronograma.findUniqueOrThrow({ where: { obraId } });
    const ficha = await tx.fichaTecnica.findUnique({
      where: { obraId },
      select: { horariosPermitidos: true, franjasRuido: true },
    });
    const tareas = await tx.tarea.findMany({
      where: { obraId },
      orderBy: [{ orden: 'asc' }, { id: 'asc' }],
      // 007 CA-8.4: las horas perdidas por bloqueo alargan la tarea.
      include: { bloqueos: { select: { horasPerdidas: true } } },
    });
    const deps = await tx.dependenciaTarea.findMany({
      where: { predecesora: { obraId } },
    });
    const cambios = await tx.cambioEstadoObra.findMany({
      where: { obraId },
      select: { a: true, fecha: true },
    });
    const ancla = aDia(cron.inicioPrevisto);
    const feriados = await tx.feriado.findMany({
      where: { fecha: { gte: cron.inicioPrevisto } },
      select: { fecha: true },
    });
    const ids = tareas.map((t) => t.id);
    const [materiales, encargos] = await Promise.all([
      this.entregas.fechaEntrega(ids),
      this.encargos.primerDia(ids),
    ]);
    // Spec 014 (CA-3.3, plan §6.7): gana el día mayor entre la entrega de
    // materiales (009) y el día siguiente a la entrega del encargo.
    const entrega = (id: string): Dia | null => {
      const m = materiales.get(id) ?? null;
      const e = encargos.get(id) ?? null;
      return m && e ? (m > e ? m : e) : (m ?? e);
    };
    const contratistas = [
      ...new Set(tareas.map((t) => t.contratistaPrevistoId).filter(Boolean)),
    ] as string[];
    const ajenas = contratistas.length
      ? await tx.ocupacionTarea.findMany({
          where: {
            contratistaId: { in: contratistas },
            obraId: { not: obraId },
            fecha: { gte: cron.inicioPrevisto },
          },
          include: { tarea: { select: { modalidad: true } } },
        })
      : [];
    const horarios = ficha?.horariosPermitidos as Franja[] | null | undefined;
    return {
      obraId,
      version: cron.version,
      ancla,
      calendario: {
        feriados: new Set(feriados.map((f) => aDia(f.fecha))),
        bloqueos: tramosSuspendidos(cambios, hoy),
        // Sin franjas cargadas, la ficha no restringe.
        permitidas: horarios?.length ? horarios : null,
        ruido: (ficha?.franjasRuido as Franja[] | null | undefined) ?? null,
      },
      tareas: tareas.map((t) => ({
        id: t.id,
        horas: t.duracionHoras
          ? Number(t.duracionHoras) +
            t.bloqueos.reduce((h, b) => h + Number(b.horasPerdidas), 0)
          : null,
        modalidad: t.modalidad,
        ruidosa: t.ruidosa,
        noAntesDe: aDiaONull(t.noAntesDe),
        entrega: entrega(t.id),
        contratistaId: t.contratistaPrevistoId,
      })),
      dependencias: deps.map((d) => ({
        predecesoraId: d.predecesoraId,
        sucesoraId: d.sucesoraId,
      })),
      ocupacionAjena: ajenas.map((o) => ({
        obraId: o.obraId,
        tareaId: o.tareaId,
        contratistaId: o.contratistaId as string,
        fecha: aDia(o.fecha),
        turno: o.turno,
        diaCompleto: o.tarea.modalidad === 'DIA_COMPLETO',
      })),
    };
  }
}
