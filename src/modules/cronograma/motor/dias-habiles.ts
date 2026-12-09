import {
  type Calendario,
  type Dia,
  esDiaDeObra,
  sumarDias,
} from './calendario.js';

/**
 * Días de obra en [desde, hasta): desvíos (CA-6.4) y duración de una
 * suspensión (CA-7.2). Negativo si `hasta` es anterior.
 */
export function diasHabilesEntre(
  desde: Dia,
  hasta: Dia,
  cal: Calendario,
): number {
  if (desde === hasta) return 0;
  if (hasta < desde) return -diasHabilesEntre(hasta, desde, cal);
  let n = 0;
  for (let d = desde; d < hasta; d = sumarDias(d, 1))
    if (esDiaDeObra(d, cal)) n++;
  return n;
}

/** El n-ésimo día de obra después de `d` (n = 0: el mismo día). */
export function sumarDiasHabiles(d: Dia, n: number, cal: Calendario): Dia {
  let actual = d;
  for (let falta = n; falta > 0;) {
    actual = sumarDias(actual, 1);
    if (esDiaDeObra(actual, cal)) falta--;
  }
  return actual;
}
