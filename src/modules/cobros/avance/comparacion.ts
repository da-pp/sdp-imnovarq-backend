import {
  comparar as compararDec,
  dec,
  dividir,
  esCero,
  multiplicar,
  restar,
  texto,
} from '../../presupuestos/dominio/decimal.js';

export type Comparacion = {
  pagadoPct: string;
  ejecutadoPct: string | null;
  diferenciaPct: string | null;
  alerta: boolean;
};

/**
 * RF-9: % pagado (lo cobrado sobre el total del plan) contra % ejecutado
 * (avance certificado, spec 007). CA-9.3: alerta si lo pagado supera lo
 * ejecutado en más que el umbral (puntos porcentuales). Decimal exacto.
 */
export function comparar(e: {
  total: string;
  pagado: string;
  ejecutadoPct: string | null;
  umbralPct: number;
}): Comparacion {
  const total = dec(e.total);
  const pagado = esCero(total)
    ? dec('0')
    : dividir(multiplicar(dec(e.pagado), dec('100')), total, 2);
  const pagadoPct = texto(pagado);
  if (e.ejecutadoPct === null)
    return {
      pagadoPct,
      ejecutadoPct: null,
      diferenciaPct: null,
      alerta: false,
    };
  const ejecutado = dec(e.ejecutadoPct);
  const diferencia = restar(pagado, ejecutado);
  return {
    pagadoPct,
    ejecutadoPct: texto(ejecutado),
    diferenciaPct: texto(diferencia),
    alerta: compararDec(diferencia, dec(e.umbralPct)) > 0,
  };
}
