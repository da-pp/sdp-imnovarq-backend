// Spec 007, RF-11: % de avance y monto ejecutado de la obra. Puro y exacto
// (Constitución: montos sin float), con el decimal de la 003.
import { precioDeItem } from '../../presupuestos/dominio/calculadora.js';
import {
  CERO,
  type Dec,
  centavos,
  comparar,
  dec,
  dividir,
  esCero,
  multiplicar,
  sumar,
  texto,
} from '../../presupuestos/dominio/decimal.js';
import { TERMINADAS, type EstadoTarea } from './estados.js';

export type ItemDeTarea = {
  /** Cantidad del ítem que lleva esta tarea (puede ser parte del ítem, CA-1.1). */
  cantidad: string;
  precioMo: string;
  precioMat: string;
  costoMo: string;
  costoMat: string;
  matACargoCliente: boolean;
};

export type TareaParaAvance = {
  estado: EstadoTarea;
  items: readonly ItemDeTarea[];
  /** Encargos (CA-11.3): precio de la partida de la tarea. */
  precioPartida?: string | null;
};

/**
 * Peso de una tarea = precio al cliente de lo que lleva (CA-11.1): sus ítems a
 * la cantidad que tiene asignada, o el precio de su partida (CA-11.3). Los
 * ítems con material a cargo del cliente pesan solo por la mano de obra.
 */
export function pesoDe(t: TareaParaAvance): Dec {
  let peso = t.precioPartida ? dec(t.precioPartida) : CERO;
  for (const i of t.items)
    peso = sumar(peso, precioDeItem({ ...i, rubroId: '' }).precio);
  return peso;
}

function fraccion(tareas: readonly TareaParaAvance[]) {
  let total: Dec = CERO;
  let hecho: Dec = CERO;
  // Las canceladas (solo al cancelar la obra) siguen en el denominador: el
  // avance es sobre todas las tareas (CA-11.1) y no salta a 100 % al cancelar.
  for (const t of tareas) {
    const p = pesoDe(t);
    total = sumar(total, p);
    if (TERMINADAS.includes(t.estado)) hecho = sumar(hecho, p);
  }
  return { total, hecho };
}

/** CA-11.1: "37.50"; null si las tareas no tienen peso (sin ítems ni partidas). */
export function avancePct(tareas: readonly TareaParaAvance[]): string | null {
  const { total, hecho } = fraccion(tareas);
  if (esCero(total)) return null;
  return texto(dividir(multiplicar(hecho, dec('100')), total, 2));
}

/**
 * CA-11.4: parte del total aceptado (con imprevistos e IVA) que corresponde a
 * las tareas aprobadas o pagadas, al centavo. "0.00" si no hay peso.
 */
export function ejecutado(
  tareas: readonly TareaParaAvance[],
  totalPresupuesto: string,
): string {
  const { total, hecho } = fraccion(tareas);
  if (esCero(total)) return '0.00';
  const r = centavos(
    dividir(multiplicar(dec(totalPresupuesto), hecho), total, 2),
  );
  // Nunca más que el total, aun con redondeos.
  return texto(
    comparar(r, dec(totalPresupuesto)) > 0 ? dec(totalPresupuesto) : r,
  );
}
