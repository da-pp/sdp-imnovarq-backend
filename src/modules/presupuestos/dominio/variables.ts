/**
 * Motor de variables de las cláusulas (RF-4, plan §6.1): {N} es la vigencia
 * en días, {plan} el plan de cuotas en palabras; {dias_entrega} y
 * {meses_garantia} las carga la Arquitecta en cada presupuesto.
 */
export const VARIABLES = [
  'N',
  'plan',
  'dias_entrega',
  'meses_garantia',
] as const;
export type Variable = (typeof VARIABLES)[number];

const PATRON = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** Variables del texto (sin repetir), en orden de aparición. */
export function variablesDe(texto: string): string[] {
  return [...new Set([...texto.matchAll(PATRON)].map((m) => m[1]))];
}

/** Las que no existen; vacío si el texto es válido. */
export function desconocidas(texto: string): string[] {
  return variablesDe(texto).filter(
    (v) => !(VARIABLES as readonly string[]).includes(v),
  );
}

export type Valores = Partial<Record<Variable, string | number | null>>;

/**
 * Reemplaza las variables con valor; las que no tienen quedan a la vista para
 * completarlas (y `faltan` las lista, para bloquear el envío).
 */
export function resolver(
  texto: string,
  valores: Valores,
): { texto: string; faltan: string[] } {
  const faltan: string[] = [];
  const resultado = texto.replace(PATRON, (entero, nombre: string) => {
    const v = valores[nombre as Variable];
    if (v == null || v === '') {
      if (!faltan.includes(nombre)) faltan.push(nombre);
      return entero;
    }
    return String(v);
  });
  return { texto: resultado, faltan };
}

/** «70 % al aceptar (seña), 30 % contra entrega» para {plan}. */
export function planEnTexto(
  cuotas: {
    monto: string;
    porcentaje: string | null;
    disparador: string;
  }[],
  moneda: 'ARS' | 'USD',
): string {
  const signo = moneda === 'USD' ? 'US$' : '$';
  return cuotas
    .map((c) => {
      const cuanto =
        c.porcentaje != null
          ? `${c.porcentaje.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')} %`
          : `${signo} ${c.monto}`;
      return `${cuanto} ${c.disparador.toLowerCase()}`;
    })
    .join(', ');
}

const fecha = (iso: string) => {
  const [a, m, d] = iso.split('-');
  return `${d}/${m}/${a}`;
};

/** El disparador de una cuota en palabras, para el cliente y el PDF. */
export function disparadorEnTexto(
  tipo: string,
  valor: Record<string, unknown> | null,
): string {
  const v = valor as {
    fecha?: string;
    hito?: string;
    dias?: number;
    desde?: string;
  } | null;
  switch (tipo) {
    case 'AL_ACEPTAR':
      return 'Al aceptar (seña)';
    case 'FECHA':
      return `El ${fecha(v?.fecha ?? '')}`;
    case 'HITO_CRONOGRAMA':
    case 'HITO_EVENTO':
      return v?.hito ?? '';
    case 'RELATIVO':
      return `A los ${v?.dias ?? 0} días${v?.desde ? ` de ${v.desde.toLowerCase()}` : ''}`;
    default:
      return tipo;
  }
}
