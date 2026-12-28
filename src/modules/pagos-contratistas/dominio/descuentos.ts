// Spec 010, RF-8 a RF-10 (CA-8.2, CA-9.2, CA-10.1; H18): descuento de anticipos
// en un pago. Puro y exacto, sin float (Constitución VII).
import {
  CERO,
  type Dec,
  comparar,
  dec,
  restar,
  sumar,
  texto,
} from '../../presupuestos/dominio/decimal.js';

/** Anticipo con saldo del contratista; `fecha` "AAAA-MM-DD". */
export type AnticipoParaDescuento = {
  id: string;
  obraId: string;
  tareaId: string | null;
  saldo: string;
  fecha: string;
};

/** Tarea elegida para el pago; `monto` = `monto_contratista`. */
export type TareaParaPago = {
  id: string;
  obraId: string;
  monto: string;
  /** Para ordenar el reparto (ISO; se compara como texto). */
  aprobadaEn: string;
};

export type Descuento = { anticipoId: string; monto: string };
export type DescuentoPorTarea = Descuento & { tareaId: string };

export type ResultadoValidacion =
  | { ok: true }
  | {
      ok: false;
      anticipoId: string;
      motivo:
        | 'EXCEDE_SALDO'
        | 'EXCEDE_TOTAL'
        | 'DE_OTRO_CONTRATISTA'
        | 'MONTO_INVALIDO';
    };

const min = (x: Dec, y: Dec) => (comparar(x, y) <= 0 ? x : y);
const suma = (montos: readonly string[]) =>
  montos.reduce((s, m) => sumar(s, dec(m)), CERO);
const porTexto = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);

/** 0: anticipo de una de las tareas; 1: de una de sus obras; 2: el resto. */
function cercania(
  anticipo: Pick<AnticipoParaDescuento, 'obraId' | 'tareaId'>,
  tareas: readonly TareaParaPago[],
): number {
  if (anticipo.tareaId && tareas.some((t) => t.id === anticipo.tareaId))
    return 0;
  if (tareas.some((t) => t.obraId === anticipo.obraId)) return 1;
  return 2;
}

/**
 * Propuesta (CA-9.2): primero los anticipos de las tareas elegidas, después
 * los de sus obras, después el resto; en cada grupo del más viejo al más
 * nuevo, hasta cubrir el total de las tareas.
 */
export function proponer(
  anticipos: readonly AnticipoParaDescuento[],
  tareas: readonly TareaParaPago[],
): Descuento[] {
  let resta = suma(tareas.map((t) => t.monto));
  const orden = [...anticipos].sort(
    (x, y) =>
      cercania(x, tareas) - cercania(y, tareas) ||
      porTexto(x.fecha, y.fecha) ||
      porTexto(x.id, y.id),
  );
  const descuentos: Descuento[] = [];
  for (const an of orden) {
    if (comparar(resta, CERO) <= 0) break;
    const monto = min(dec(an.saldo), resta);
    if (comparar(monto, CERO) <= 0) continue;
    descuentos.push({ anticipoId: an.id, monto: texto(monto) });
    resta = restar(resta, monto);
  }
  return descuentos;
}

/**
 * Cada descuento es mayor que 0, de un anticipo del contratista (`anticipos`)
 * y, sumado por anticipo, no supera su saldo; la suma no supera el total.
 * Devuelve el primer problema.
 */
export function validar(
  descuentos: readonly Descuento[],
  anticipos: readonly Pick<AnticipoParaDescuento, 'id' | 'saldo'>[],
  total: string,
): ResultadoValidacion {
  const saldos = new Map(anticipos.map((an) => [an.id, dec(an.saldo)]));
  const usado = new Map<string, Dec>();
  let acumulado = CERO;
  for (const d of descuentos) {
    const monto = dec(d.monto);
    if (comparar(monto, CERO) <= 0)
      return { ok: false, anticipoId: d.anticipoId, motivo: 'MONTO_INVALIDO' };
    const saldo = saldos.get(d.anticipoId);
    if (!saldo)
      return {
        ok: false,
        anticipoId: d.anticipoId,
        motivo: 'DE_OTRO_CONTRATISTA',
      };
    const usadoAhora = sumar(usado.get(d.anticipoId) ?? CERO, monto);
    if (comparar(usadoAhora, saldo) > 0)
      return { ok: false, anticipoId: d.anticipoId, motivo: 'EXCEDE_SALDO' };
    usado.set(d.anticipoId, usadoAhora);
    acumulado = sumar(acumulado, monto);
    if (comparar(acumulado, dec(total)) > 0)
      return { ok: false, anticipoId: d.anticipoId, motivo: 'EXCEDE_TOTAL' };
  }
  return { ok: true };
}

/**
 * Reparto por tarea (H18). Se aplican primero los anticipos de una tarea del
 * pago, después los de sus obras y después el resto; cada uno, primero a su
 * tarea, después a las de su obra y después al resto, por orden de aprobación.
 * Ninguna tarea recibe más que su monto. Supone `validar` aprobado: si los
 * descuentos superan el total, lanza.
 */
export function repartir(
  tareas: readonly TareaParaPago[],
  descuentos: readonly Descuento[],
  anticipos: readonly Pick<
    AnticipoParaDescuento,
    'id' | 'obraId' | 'tareaId'
  >[],
): DescuentoPorTarea[] {
  const deAnticipo = new Map(anticipos.map((an) => [an.id, an]));
  const origen = (d: Descuento) => {
    const an = deAnticipo.get(d.anticipoId);
    if (!an) throw new Error(`Anticipo desconocido: ${d.anticipoId}`);
    return an;
  };
  const libre = new Map(tareas.map((t) => [t.id, dec(t.monto)]));
  const porAprobacion = [...tareas].sort(
    (x, y) => porTexto(x.aprobadaEn, y.aprobadaEn) || porTexto(x.id, y.id),
  );
  const orden = descuentos
    .map((d, i) => ({ d, i, c: cercania(origen(d), tareas) }))
    .sort((x, y) => x.c - y.c || x.i - y.i);

  const reparto: DescuentoPorTarea[] = [];
  for (const { d } of orden) {
    const an = origen(d);
    const destino = [...porAprobacion].sort(
      (x, y) => rango(x, an) - rango(y, an),
    );
    let resta = dec(d.monto);
    for (const tarea of destino) {
      if (comparar(resta, CERO) <= 0) break;
      const disponible = libre.get(tarea.id) ?? CERO;
      const monto = min(disponible, resta);
      if (comparar(monto, CERO) <= 0) continue;
      reparto.push({
        anticipoId: d.anticipoId,
        tareaId: tarea.id,
        monto: texto(monto),
      });
      libre.set(tarea.id, restar(disponible, monto));
      resta = restar(resta, monto);
    }
    if (comparar(resta, CERO) > 0)
      throw new Error('Los descuentos superan el total de las tareas');
  }
  return reparto;
}

/** 0: la tarea del anticipo; 1: de su obra; 2: el resto (sort estable). */
function rango(
  tarea: TareaParaPago,
  an: Pick<AnticipoParaDescuento, 'obraId' | 'tareaId'>,
): number {
  if (an.tareaId === tarea.id) return 0;
  return tarea.obraId === an.obraId ? 1 : 2;
}
