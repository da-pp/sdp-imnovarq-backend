import {
  dec,
  esCero,
  esNegativo,
  restar,
  texto,
} from '../../presupuestos/dominio/decimal.js';

export type PartesSaldo = {
  cobrado: string;
  ejecutado: string;
  comprometido: string;
  gastos: string;
};

/**
 * CA-7.2, por moneda: lo cobrado menos lo ejecutado, lo comprometido y los
 * gastos del cliente (N-017). Positivo: el estudio devuelve; negativo: el
 * cliente debe un cobro final. Decimal exacto, como texto.
 */
export function saldoDeCancelacion(p: PartesSaldo): string {
  const s = [p.ejecutado, p.comprometido, p.gastos].reduce(
    (acc, x) => restar(acc, dec(x)),
    dec(p.cobrado),
  );
  return texto(s);
}

export type Sentido = 'DEVOLVER' | 'COBRAR' | 'SALDADO';

export function sentido(saldo: string): Sentido {
  const d = dec(saldo);
  if (esCero(d)) return 'SALDADO';
  return esNegativo(d) ? 'COBRAR' : 'DEVOLVER';
}
