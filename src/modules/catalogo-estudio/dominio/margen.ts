// Spec 013 (plan §4, CA-3.2, CA-4.3): margen de un producto y totales de una
// venta, en decimal exacto (presupuestos/dominio/decimal.ts), nunca float. El
// margen no se guarda: se calcula de precio y costo (como N-044 y N-051). Puro.
import {
  CERO,
  type Dec,
  centavos,
  dec,
  dividir,
  esCero,
  multiplicar,
  restar,
  sumar,
  texto,
} from '../../presupuestos/dominio/decimal.js';

/** Texto o Decimal de Prisma. */
type Monto = string | { toString(): string };

const CIEN = dec('100');

export type Margen = {
  /** precio − costo, al centavo; negativo si el costo supera el precio. */
  monto: string;
  /** (precio − costo) / precio, en por ciento con 2 decimales; null con precio 0. */
  porcentaje: string | null;
};

export function margen(precio: Monto, costo: Monto): Margen {
  const p = dec(precio.toString());
  const m = restar(p, dec(costo.toString()));
  return {
    monto: texto(m),
    porcentaje: esCero(p) ? null : texto(dividir(multiplicar(m, CIEN), p, 2)),
  };
}

/** Cantidad × precio unitario al centavo, mitad hacia arriba (como los subtotales de la 003). */
const linea = (cantidad: Monto, unitario: Monto): Dec =>
  centavos(multiplicar(dec(cantidad.toString()), dec(unitario.toString())));

export const totalLinea = (cantidad: Monto, precioUnitario: Monto): string =>
  texto(linea(cantidad, precioUnitario));

export type LineaParaTotales = {
  cantidad: Monto;
  precioUnitario: Monto;
  costoUnitario: Monto;
};

/** Total, costo y margen de una venta: suma de líneas redondeadas al centavo. */
export function totales(lineas: readonly LineaParaTotales[]): {
  total: string;
  costo: string;
  margen: string;
} {
  let total = CERO;
  let costo = CERO;
  for (const l of lineas) {
    total = sumar(total, linea(l.cantidad, l.precioUnitario));
    costo = sumar(costo, linea(l.cantidad, l.costoUnitario));
  }
  return {
    total: texto(total),
    costo: texto(costo),
    margen: texto(restar(total, costo)),
  };
}
