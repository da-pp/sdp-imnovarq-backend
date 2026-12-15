// Spec 007, CA-1.1: unir y dividir tareas sin perder ni duplicar cantidades.
import {
  CERO,
  type Dec,
  comparar,
  dec,
  escalar,
  esCero,
  esNegativo,
  restar,
  sumar,
  texto,
} from '../../presupuestos/dominio/decimal.js';

export type Alcance = { itemId: string; cantidad: string }[];

const a3 = (d: Dec) => texto(escalar(d, 3), 3);

/** Unir: las cantidades de cada ítem se suman. */
export function unirAlcances(alcances: readonly Alcance[]): Alcance {
  const suma = new Map<string, Dec>();
  for (const al of alcances)
    for (const x of al)
      suma.set(x.itemId, sumar(suma.get(x.itemId) ?? CERO, dec(x.cantidad)));
  return [...suma].map(([itemId, c]) => ({ itemId, cantidad: a3(c) }));
}

export type DiferenciaReparto = {
  itemId: string;
  esperado: string;
  repartido: string;
};

/**
 * Dividir: por cada ítem, las partes suman exactamente lo que tenía la tarea
 * (plan §5.4). Devuelve las diferencias (vacío = cuadra). Una parte no puede
 * llevar un ítem que la tarea no tenía, ni cantidades ≤ 0.
 */
export function diferenciasDivision(
  original: Alcance,
  partes: readonly Alcance[],
): DiferenciaReparto[] {
  const esperado = new Map(original.map((x) => [x.itemId, dec(x.cantidad)]));
  const repartido = new Map<string, Dec>();
  for (const p of partes)
    for (const x of p) {
      const c = dec(x.cantidad);
      if (esNegativo(c) || esCero(c))
        throw new RangeError(`Cantidad no positiva para el ítem ${x.itemId}`);
      repartido.set(x.itemId, sumar(repartido.get(x.itemId) ?? CERO, c));
    }
  const ids = new Set([...esperado.keys(), ...repartido.keys()]);
  const difs: DiferenciaReparto[] = [];
  for (const itemId of ids) {
    const e = esperado.get(itemId) ?? CERO;
    const r = repartido.get(itemId) ?? CERO;
    if (comparar(e, r) !== 0)
      difs.push({ itemId, esperado: a3(e), repartido: a3(r) });
  }
  return difs;
}

/**
 * Asignar una cantidad de un ítem a una tarea: la suma entre tareas no supera
 * la del ítem (CA-1.1). Devuelve lo que queda libre (negativo = se pasa).
 */
export function libreDelItem(
  cantidadItem: string,
  asignadas: readonly string[],
): string {
  return a3(asignadas.reduce((s, c) => restar(s, dec(c)), dec(cantidadItem)));
}
