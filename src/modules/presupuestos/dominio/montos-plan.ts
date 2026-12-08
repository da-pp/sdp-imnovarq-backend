import {
  CERO,
  dec,
  dividir,
  esCero,
  multiplicar,
  restar,
  sumar,
  texto,
} from './decimal.js';

export type CuotaGuardada = {
  numero: number;
  monto: { toString(): string };
  porcentaje: { toString(): string } | null;
};

/**
 * Montos del plan para un total (plan §6.1): una cuota con porcentaje sigue al
 * total; una con monto fijo queda igual. Si los porcentajes completan el 100 %
 * del resto, la última con porcentaje absorbe el redondeo, así el plan suma
 * exacto.
 */
export function montosDelPlan(
  cuotas: CuotaGuardada[],
  total: string,
): string[] {
  const t = dec(total);
  const fijos = cuotas
    .filter((c) => c.porcentaje == null)
    .reduce((s, c) => sumar(s, dec(c.monto.toString())), CERO);
  const montos = cuotas.map((c) =>
    c.porcentaje == null
      ? dec(c.monto.toString())
      : dividir(multiplicar(t, dec(c.porcentaje.toString())), dec('100'), 2),
  );
  const conPct = cuotas
    .map((c, i) => (c.porcentaje == null ? -1 : i))
    .filter((i) => i >= 0);
  const sumaPct = conPct.reduce(
    (s, i) => sumar(s, dec(cuotas[i].porcentaje!.toString())),
    CERO,
  );
  if (conPct.length && esCero(restar(sumaPct, dec('100'))) && esCero(fijos)) {
    const ultima = conPct.at(-1)!;
    const otras = montos.reduce(
      (s, m, i) => (i === ultima ? s : sumar(s, m)),
      CERO,
    );
    montos[ultima] = restar(t, otras);
  }
  return montos.map((m) => texto(m));
}
