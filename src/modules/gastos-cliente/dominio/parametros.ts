// Spec 012 (regla 6, H3, H7, CA-3.1, CA-5.2): umbral de aprobación previa y
// mínimo del fondo. Los valores por obra de la cuenta pisan a los globales
// (ParametrosGastosCliente). Decimal exacto. Puro.
import {
  CERO,
  centavos,
  comparar,
  dec,
  dividir,
  multiplicar,
  texto,
} from '../../presupuestos/dominio/decimal.js';

/** Texto o Decimal de Prisma. */
type Monto = string | { toString(): string };

const d = (v: Monto) => dec(v.toString());

/** Umbral de la cuenta o, si es nulo, el global de su moneda. */
export const umbralDe = (
  cuenta: { umbral: Monto | null },
  porDefecto: Monto,
): string => texto(d(cuenta.umbral ?? porDefecto));

/**
 * Mínimo del fondo: el absoluto de la cuenta o `pct` % del último depósito
 * validado, al centavo (mitad hacia arriba); 0 sin depósitos.
 */
export function minimoDe(
  cuenta: { minimoReposicion: Monto | null },
  ultimoDeposito: Monto | null,
  pct: number,
): string {
  if (cuenta.minimoReposicion !== null)
    return texto(d(cuenta.minimoReposicion));
  if (ultimoDeposito === null) return texto(CERO);
  return texto(
    centavos(
      dividir(multiplicar(d(ultimoDeposito), dec(String(pct))), dec('100'), 2),
    ),
  );
}

/** H3: estricto; igual al umbral no exige aprobación. */
export const superaUmbral = (monto: Monto, umbral: Monto) =>
  comparar(d(monto), d(umbral)) > 0;

/** CA-5.2, H7: un aviso por cruce, de ≥ mínimo a < mínimo. */
export const cruzoMinimo = (antes: Monto, despues: Monto, minimo: Monto) =>
  comparar(d(antes), d(minimo)) >= 0 && comparar(d(despues), d(minimo)) < 0;
