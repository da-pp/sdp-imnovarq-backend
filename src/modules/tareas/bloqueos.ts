// Spec 007, CA-8.4 y S7: cada día de obra que pasa con la tarea bloqueada
// suma a su duración las horas que tenía planificadas ese día. Lo usan el job
// horario y el consumidor `cronograma` de bloqueada/desbloqueada, dentro del
// recálculo de la obra (mismo candado del cronograma).
import type { Prisma } from '../../generated/prisma/client.js';
import { aDia } from '../cronograma/dias.js';
import { sumarDias, type Dia } from '../cronograma/motor/calendario.js';
import { hoyEnArgentina } from '../cobros/disparadores/fechas.js';
import { dec, esCero, sumar, texto } from '../presupuestos/dominio/decimal.js';
import { horasPerdidas } from './dominio/metricas.js';

type Tx = Prisma.TransactionClient;

/**
 * Último día que cuenta: un día cuenta cuando terminó bloqueado. Abierto,
 * hasta ayer; cerrado, hasta el día anterior al desbloqueo.
 */
export function hastaDe(desbloqueadaEn: Date | null, hoy: Dia): Dia {
  const ayer = sumarDias(hoy, -1);
  if (!desbloqueadaEn) return ayer;
  const antes = sumarDias(aDia(hoyEnArgentina(desbloqueadaEn)), -1);
  return antes < ayer ? antes : ayer;
}

/**
 * Suma las horas perdidas que falten de los bloqueos de la obra y avanza
 * `computado_hasta`. Devuelve true si cambió alguna duración.
 */
export async function computarBloqueos(
  tx: Tx,
  obraId: string,
  hoy: Dia,
): Promise<boolean> {
  const bloqueos = await tx.bloqueoTarea.findMany({
    where: { tarea: { obraId } },
    orderBy: { bloqueadaEn: 'asc' },
  });
  let cambio = false;
  for (const b of bloqueos) {
    const desde = aDia(hoyEnArgentina(b.bloqueadaEn));
    const hasta = hastaDe(b.desbloqueadaEn, hoy);
    const ya = b.computadoHasta ? aDia(b.computadoHasta) : sumarDias(desde, -1);
    if (hasta <= ya) continue;
    const ocupaciones = await tx.ocupacionTarea.findMany({
      where: {
        tareaId: b.tareaId,
        fecha: {
          gt: new Date(`${ya}T00:00:00Z`),
          lte: new Date(`${hasta}T00:00:00Z`),
        },
      },
      select: { fecha: true, horas: true },
    });
    const nuevas = horasPerdidas(
      ocupaciones.map((o) => ({
        fecha: aDia(o.fecha),
        horas: o.horas.toString(),
      })),
      ya,
      hasta,
    );
    await tx.bloqueoTarea.update({
      where: { id: b.id },
      data: {
        horasPerdidas: texto(
          sumar(dec(b.horasPerdidas.toString()), dec(nuevas)),
        ),
        computadoHasta: new Date(`${hasta}T00:00:00Z`),
      },
    });
    if (!esCero(dec(nuevas))) cambio = true;
  }
  return cambio;
}
