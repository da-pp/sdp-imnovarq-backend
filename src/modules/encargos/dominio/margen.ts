// Spec 014 (H10, CA-5.1, CA-5.2): margen presupuestado y real por moneda, en
// decimal exacto (presupuestos/dominio/decimal.ts), nunca float. No se guarda:
// se calcula (como N-044 y N-051). Sin conversión entre monedas (regla 2). Puro.
import type {
  EstadoPagoProveedor,
  Moneda,
} from '../../../generated/prisma/enums.js';
import {
  CERO,
  type Dec,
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
const MONEDAS: readonly Moneda[] = ['ARS', 'USD'];

export type MargenPresupuestado = {
  moneda: Moneda;
  precio: string;
  costo: string;
  /** precio − costo; negativo si el costo supera el precio. */
  monto: string;
  /** monto / precio en por ciento con 2 decimales; null con precio 0. */
  porcentaje: string | null;
};

/** Σ (precio − costo) de las partidas aceptadas, en la moneda del encargo. */
export function margenPresupuestado(
  moneda: Moneda,
  partidasAceptadas: readonly { precio: Monto; costo: Monto }[],
): MargenPresupuestado {
  let precio = CERO;
  let costo = CERO;
  for (const p of partidasAceptadas) {
    precio = sumar(precio, dec(p.precio.toString()));
    costo = sumar(costo, dec(p.costo.toString()));
  }
  const monto = restar(precio, costo);
  return {
    moneda,
    precio: texto(precio),
    costo: texto(costo),
    monto: texto(monto),
    porcentaje: esCero(precio)
      ? null
      : texto(dividir(multiplicar(monto, CIEN), precio, 2)),
  };
}

export type PagoParaMargen = {
  moneda: Moneda;
  monto: Monto;
  estado: EstadoPagoProveedor;
};

export type MontoMoneda = { moneda: Moneda; monto: Monto };

function porMoneda(montos: readonly MontoMoneda[]): Map<Moneda, Dec> {
  const r = new Map<Moneda, Dec>();
  for (const m of montos)
    r.set(m.moneda, sumar(r.get(m.moneda) ?? CERO, dec(m.monto.toString())));
  return r;
}

const vigentes = (pagos: readonly PagoParaMargen[]) =>
  pagos.filter((p) => p.estado === 'REGISTRADO');

/** Pagado vigente al proveedor por moneda (sin anulados), ARS antes que USD. */
export function pagado(
  pagos: readonly PagoParaMargen[],
): { moneda: Moneda; monto: string }[] {
  const m = porMoneda(vigentes(pagos));
  return MONEDAS.filter((x) => m.has(x)).map((moneda) => ({
    moneda,
    monto: texto(m.get(moneda)!),
  }));
}

/** Cobrado al cliente − pagado vigente al proveedor, una fila por moneda que aparezca. */
export function margenReal(
  cobrado: readonly MontoMoneda[],
  pagos: readonly PagoParaMargen[],
): { moneda: Moneda; cobrado: string; pagado: string; margen: string }[] {
  const c = porMoneda(cobrado);
  const p = porMoneda(vigentes(pagos));
  return MONEDAS.filter((x) => c.has(x) || p.has(x)).map((moneda) => {
    const co = c.get(moneda) ?? CERO;
    const pa = p.get(moneda) ?? CERO;
    return {
      moneda,
      cobrado: texto(co),
      pagado: texto(pa),
      margen: texto(restar(co, pa)),
    };
  });
}
