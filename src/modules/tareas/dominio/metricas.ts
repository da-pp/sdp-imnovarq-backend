// Spec 007: métricas del contratista (CA-2.1, CA-7.2) y horas perdidas por
// bloqueo (CA-8.4). Puras.
import {
  type Calendario,
  sumarDias,
} from '../../cronograma/motor/calendario.js';
import { diasHabilesEntre } from '../../cronograma/motor/dias-habiles.js';
import {
  CERO,
  dec,
  dividir,
  multiplicar,
  sumar,
  texto,
} from '../../presupuestos/dominio/decimal.js';

export type Calificacion = {
  calidad: number;
  puntualidad: number;
  limpieza: number;
};

/** Promedio interno (solo la Arquitecta, CA-6.3), con un decimal; null sin calificaciones. */
export function promedioCalificacion(
  cs: readonly Calificacion[],
): string | null {
  if (!cs.length) return null;
  const suma = cs.reduce(
    (s, c) => s + c.calidad + c.puntualidad + c.limpieza,
    0,
  );
  return texto(dividir(dec(String(suma)), dec(String(cs.length * 3)), 1), 1);
}

/**
 * CA-7.2: tareas que entregó con al menos un pedido de correcciones, sobre las
 * tareas que entregó (la definición de la 010). null si no entregó ninguna.
 */
export function pctCorrecciones(
  entregadas: number,
  conCorrecciones: number,
): string | null {
  if (!entregadas) return null;
  return texto(
    dividir(
      multiplicar(dec(String(conCorrecciones)), dec('100')),
      dec(String(entregadas)),
      2,
    ),
  );
}

/** CA-7.2: días de obra entre el fin planificado y la aprobación, si es positivo. */
export function diasAtraso(
  finPlanificado: string | null,
  aprobadaEl: string,
  cal: Calendario,
): number {
  if (!finPlanificado || aprobadaEl <= finPlanificado) return 0;
  return Math.max(
    0,
    diasHabilesEntre(
      sumarDias(finPlanificado, 1),
      sumarDias(aprobadaEl, 1),
      cal,
    ),
  );
}

/**
 * CA-8.4: horas perdidas por un bloqueo entre `desdeExcl` (lo ya computado; null
 * = nada) y `hastaIncl`: las horas que la tarea tenía planificadas cada día de
 * obra de ese tramo. Las ocupaciones ya están solo en días de obra.
 */
export function horasPerdidas(
  ocupaciones: readonly { fecha: string; horas: string }[],
  desdeExcl: string | null,
  hastaIncl: string,
): string {
  let h = CERO;
  for (const o of ocupaciones)
    if ((desdeExcl === null || o.fecha > desdeExcl) && o.fecha <= hastaIncl)
      h = sumar(h, dec(o.horas));
  return texto(h);
}
