// Spec 007, CA-1.2: monto a pagar al contratista. Exacto, sin float.
import {
  CERO,
  type Dec,
  centavos,
  comparar,
  dec,
  dividir,
  esCero,
  esNegativo,
  multiplicar,
  restar,
  sumar,
  texto,
} from '../../presupuestos/dominio/decimal.js';

/** Monto por defecto = Σ centavos(cantidad × costo de mano de obra). */
export function montoPorDefecto(
  items: readonly { cantidad: string; costoMo: string }[],
): string | null {
  if (!items.length) return null;
  return texto(
    items.reduce(
      (s, i) =>
        sumar(s, centavos(multiplicar(dec(i.cantidad), dec(i.costoMo)))),
      CERO,
    ),
  );
}

/**
 * Reparte un monto entre partes según sus pesos (al dividir una tarea con el
 * monto editado, plan §5.4): cada parte al centavo y el ajuste en la última.
 * Sin pesos, en partes iguales.
 */
export function repartirMonto(
  total: string,
  pesos: readonly string[],
): string[] {
  if (!pesos.length) return [];
  const t = centavos(dec(total));
  let ps: Dec[] = pesos.map((p) => dec(p));
  let suma = ps.reduce((s, p) => sumar(s, p), CERO);
  if (esCero(suma)) {
    ps = pesos.map(() => dec('1'));
    suma = dec(String(pesos.length));
  }
  const partes = ps.map((p) => centavos(dividir(multiplicar(t, p), suma, 2)));
  const otras = partes.slice(0, -1).reduce((s, p) => sumar(s, p), CERO);
  let ultima = restar(t, otras);
  // Con redondeos, la última nunca queda negativa: se descuenta de las anteriores.
  for (let i = partes.length - 2; esNegativo(ultima) && i >= 0; i--) {
    const quitar =
      comparar(partes[i], { n: -ultima.n, escala: ultima.escala }) < 0
        ? partes[i]
        : { n: -ultima.n, escala: ultima.escala };
    partes[i] = restar(partes[i], quitar);
    ultima = sumar(ultima, quitar);
  }
  partes[partes.length - 1] = ultima;
  return partes.map((p) => texto(p));
}
