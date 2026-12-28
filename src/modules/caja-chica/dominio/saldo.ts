// Spec 011, regla 4 (plan §4, H5): el saldo del fondo no se guarda, se
// calcula. Todo en decimal exacto, sin float. Puro.
import {
  CERO,
  type Dec,
  dec,
  esNegativo,
  restar,
  sumar,
  texto,
} from '../../presupuestos/dominio/decimal.js';

export const ESTADOS_GASTO = [
  'CARGADO',
  'APROBADO',
  'RECHAZADO',
  'REINTEGRADO',
] as const;
export type EstadoGasto = (typeof ESTADOS_GASTO)[number];

/** Texto o Decimal de Prisma. */
type Monto = string | { toString(): string };

const total = (vs: readonly Monto[]) =>
  vs.reduce<Dec>((s, v) => sumar(s, dec(v.toString())), CERO);

export type ResumenFondo = {
  inicial: string;
  ampliado: string;
  /** inicial + ampliaciones. */
  asignado: string;
  gastado: Record<EstadoGasto, string> & { total: string };
  reintegrado: string;
  /** Gastos aprobados que esperan reintegro (CA-4.1). */
  porReintegrar: string;
  /** asignado + reintegrado − gastado.total; puede ser negativo (CA-2.3). */
  saldo: string;
};

export function resumen(e: {
  inicial: Monto;
  ampliaciones: readonly Monto[];
  reintegros: readonly Monto[];
  gastos: readonly { monto: Monto; estado: EstadoGasto }[];
}): ResumenFondo {
  const inicial = dec(e.inicial.toString());
  const ampliado = total(e.ampliaciones);
  const asignado = sumar(inicial, ampliado);
  const reintegrado = total(e.reintegros);
  const porEstado = Object.fromEntries(
    ESTADOS_GASTO.map((s) => [
      s,
      total(e.gastos.filter((g) => g.estado === s).map((g) => g.monto)),
    ]),
  ) as Record<EstadoGasto, Dec>;
  const gastado = total(e.gastos.map((g) => g.monto));
  return {
    inicial: texto(inicial),
    ampliado: texto(ampliado),
    asignado: texto(asignado),
    gastado: {
      CARGADO: texto(porEstado.CARGADO),
      APROBADO: texto(porEstado.APROBADO),
      RECHAZADO: texto(porEstado.RECHAZADO),
      REINTEGRADO: texto(porEstado.REINTEGRADO),
      total: texto(gastado),
    },
    reintegrado: texto(reintegrado),
    porReintegrar: texto(porEstado.APROBADO),
    saldo: texto(restar(sumar(asignado, reintegrado), gastado)),
  };
}

/** Saldo que queda después de cargar un gasto (se guarda en el gasto, CA-2.3). */
export const saldoTras = (saldo: Monto, monto: Monto) =>
  texto(restar(dec(saldo.toString()), dec(monto.toString())));

/** La advertencia de CA-2.3: el gasto dejó el saldo negativo. */
export const superaSaldo = (saldoTrasCarga: Monto) =>
  esNegativo(dec(saldoTrasCarga.toString()));
