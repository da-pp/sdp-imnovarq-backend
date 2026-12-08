/**
 * Aritmética decimal exacta con enteros (BigInt) escalados: nunca float
 * (Constitución, RNF de la spec 003). Un valor es { n, escala }: n × 10^-escala.
 */
export type Dec = { n: bigint; escala: number };

const DIEZ = (e: number) => 10n ** BigInt(e);

/** "12.345" → { n: 12345n, escala: 3 }. Admite signo; rechaza todo lo demás. */
export function dec(texto: string | number | { toString(): string }): Dec {
  const s = String(texto).trim();
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new Error(`Número decimal inválido: "${s}"`);
  const [, signo, entero, fraccion = ''] = m;
  const n = BigInt(entero + fraccion) * (signo ? -1n : 1n);
  return { n, escala: fraccion.length };
}

/** Lleva a la escala pedida; al reducirla redondea mitad hacia arriba (lejos de cero). */
export function escalar(a: Dec, escala: number): Dec {
  if (escala >= a.escala) return { n: a.n * DIEZ(escala - a.escala), escala };
  return { n: dividirRedondeando(a.n, DIEZ(a.escala - escala)), escala };
}

/** División entera con redondeo mitad hacia arriba (lejos de cero). */
export function dividirRedondeando(num: bigint, den: bigint): bigint {
  if (den === 0n) throw new Error('División por cero');
  const negativo = num < 0n !== den < 0n;
  const a = num < 0n ? -num : num;
  const b = den < 0n ? -den : den;
  const q = (a * 2n + b) / (b * 2n);
  return negativo ? -q : q;
}

export const sumar = (a: Dec, b: Dec): Dec => {
  const e = Math.max(a.escala, b.escala);
  return { n: escalar(a, e).n + escalar(b, e).n, escala: e };
};

export const restar = (a: Dec, b: Dec): Dec =>
  sumar(a, { n: -b.n, escala: b.escala });

/** Producto exacto (la escala es la suma de las escalas). */
export const multiplicar = (a: Dec, b: Dec): Dec => ({
  n: a.n * b.n,
  escala: a.escala + b.escala,
});

/** a / b redondeado a `escala` decimales. */
export function dividir(a: Dec, b: Dec, escala: number): Dec {
  // a/b × 10^escala = a.n × 10^(b.escala + escala) / (b.n × 10^a.escala)
  return {
    n: dividirRedondeando(a.n * DIEZ(b.escala + escala), b.n * DIEZ(a.escala)),
    escala,
  };
}

/** Al centavo, mitad hacia arriba. */
export const centavos = (a: Dec): Dec => escalar(a, 2);

export const CERO: Dec = { n: 0n, escala: 2 };

export const esNegativo = (a: Dec) => a.n < 0n;
export const esCero = (a: Dec) => a.n === 0n;
export const comparar = (a: Dec, b: Dec) => {
  const d = restar(a, b).n;
  return d === 0n ? 0 : d < 0n ? -1 : 1;
};

/** Texto con exactamente `escala` decimales: "1234.50". */
export function texto(a: Dec, escala = 2): string {
  const v = escalar(a, escala);
  const negativo = v.n < 0n;
  const abs = (negativo ? -v.n : v.n).toString().padStart(escala + 1, '0');
  const entero = escala ? abs.slice(0, -escala) : abs;
  const fraccion = escala ? `.${abs.slice(-escala)}` : '';
  return `${negativo ? '-' : ''}${entero}${fraccion}`;
}
