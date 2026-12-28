// Spec 009 CA-5.1: una entrega atrasada corre la tarea; no empieza antes del
// día de obra siguiente a la entrega. Devuelve el primer día calendario
// posible; el motor de la 006 salta al siguiente día con turnos. Puro.
import type {
  EstadoEntrega,
  EstadoPedidoMaterial,
  EstadoTarea,
} from '../../../generated/prisma/enums.js';
import { sumarDias } from '../../cronograma/motor/calendario.js';

type Dia = string;

export type EntregaDePedido = {
  estado: EstadoEntrega;
  /** Programada; null en una reposición todavía sin fecha. */
  fecha: Dia | null;
  /** Día (Argentina) en que se marcó recibida. */
  recibidaDia: Dia | null;
  /** La línea de este pedido llegó con faltante. */
  faltante: boolean;
};

export type TareaConPedidos = {
  tareaId: string;
  estado: EstadoTarea;
  pedidos: {
    estado: EstadoPedidoMaterial;
    fechaNecesaria: Dia;
    /** En orden de creación. */
    entregas: EntregaDePedido[];
  }[];
};

/** Solo se mueven las tareas que todavía no empezaron. */
const MOVIBLES: readonly EstadoTarea[] = [
  'PLANIFICADA',
  'ASIGNADA',
  'ACEPTADA',
  'RECHAZADA',
];

/**
 * La entrega que vale para un pedido: la recepción sin faltante (fecha real)
 * o, si no llegó, la última en tránsito con fecha. Las canceladas no cuentan.
 */
export function fechaVigente(entregas: readonly EntregaDePedido[]): Dia | null {
  const llegada = entregas.find(
    (e) =>
      (e.estado === 'RECIBIDO' || e.estado === 'CON_FALTANTES') &&
      !e.faltante &&
      e.recibidaDia,
  );
  if (llegada) return llegada.recibidaDia;
  const enCamino = entregas.filter(
    (e) => e.estado === 'EN_TRANSITO' && e.fecha,
  );
  return enCamino.length ? enCamino[enCamino.length - 1].fecha : null;
}

export function primerDiaDeTrabajo(
  tareas: readonly TareaConPedidos[],
): Map<string, Dia> {
  const r = new Map<string, Dia>();
  for (const t of tareas) {
    if (!MOVIBLES.includes(t.estado)) continue;
    let max: Dia | null = null;
    for (const p of t.pedidos) {
      if (p.estado === 'RECHAZADO') continue;
      const f = fechaVigente(p.entregas);
      if (!f || f <= p.fechaNecesaria) continue;
      const desde = sumarDias(f, 1);
      if (!max || desde > max) max = desde;
    }
    if (max) r.set(t.tareaId, max);
  }
  return r;
}
