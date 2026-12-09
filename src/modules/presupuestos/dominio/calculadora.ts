/**
 * CalculadoraPresupuesto (spec 003, plan §4 y §6.1): pura, determinista y con
 * decimal exacto. La usan la API, el PDF y los tests: los totales son los
 * mismos en todas partes.
 *
 * Convenciones: cada renglón se redondea al centavo (mitad hacia arriba); el
 * margen es precio − costo y su % es sobre el precio; los imprevistos son
 * precio (no costo) y el IVA no es margen. No hay honorarios (CA-8.4).
 */
import {
  CERO,
  centavos,
  comparar,
  dec,
  type Dec,
  dividir,
  esCero,
  esNegativo,
  multiplicar,
  restar,
  sumar,
  texto,
} from './decimal.js';

export type ItemCalculo = {
  rubroId: string;
  cantidad: string;
  costoMo: string;
  precioMo: string;
  costoMat: string;
  precioMat: string;
  matACargoCliente?: boolean;
};

export type EntradaCalculo = {
  tipo: 'OBRA' | 'ENCARGO';
  pctImprevistos: string;
  /** null: no se discrimina IVA (D-004). */
  iva: { porcentaje: string } | null;
  ambientes: { id: string; items: ItemCalculo[] }[];
  partidas: { id: string; costo: string; precio: string }[];
  /** Encargos: partidas que entran en el total (aceptación parcial); sin valor, todas. */
  partidasIncluidas?: string[];
};

export type Subtotal = {
  precio: string;
  costo: string;
  margen: string;
  margenPct: string;
};

export type ResultadoCalculo = {
  items: { precio: string; costo: string }[];
  porAmbiente: ({ id: string } & Subtotal)[];
  porRubro: ({ rubroId: string } & Subtotal)[];
  porPartida: { id: string; precio: string; costo: string }[];
  subtotal: string;
  imprevistos: string;
  iva: string | null;
  total: string;
  costo: string;
  margen: string;
  margenPct: string;
};

/** Monto o cantidad no negativa. */
function noNegativo(valor: string, campo: string): Dec {
  const d = dec(valor);
  if (esNegativo(d))
    throw new Error(`${campo} no puede ser negativo: ${valor}`);
  return d;
}

const CIEN = dec('100');

/** % del margen sobre el precio, con 2 decimales; 0 si el precio es 0. */
const pctSobre = (margen: Dec, precio: Dec) =>
  esCero(precio) ? CERO : dividir(multiplicar(margen, CIEN), precio, 2);

function subtotal(precio: Dec, costo: Dec): Subtotal {
  const margen = restar(precio, costo);
  return {
    precio: texto(precio),
    costo: texto(costo),
    margen: texto(margen),
    margenPct: texto(pctSobre(margen, precio)),
  };
}

/** Margen de un ítem del catálogo (CA-1.3). */
export function margenDe(costo: string, precio: string) {
  const m = restar(dec(precio), dec(costo));
  return {
    margen: texto(m),
    margenPct: texto(pctSobre(m, dec(precio))),
  };
}

/** Precio y costo de un ítem de obra (CA-6.1, CA-6.3). */
export function precioDeItem(i: ItemCalculo): { precio: Dec; costo: Dec } {
  const cantidad = noNegativo(i.cantidad, 'cantidad');
  const mat = !i.matACargoCliente;
  const precioUnit = sumar(
    noNegativo(i.precioMo, 'precioMo'),
    mat ? noNegativo(i.precioMat, 'precioMat') : CERO,
  );
  const costoUnit = sumar(
    noNegativo(i.costoMo, 'costoMo'),
    mat ? noNegativo(i.costoMat, 'costoMat') : CERO,
  );
  return {
    precio: centavos(multiplicar(cantidad, precioUnit)),
    costo: centavos(multiplicar(cantidad, costoUnit)),
  };
}

export function calcular(e: EntradaCalculo): ResultadoCalculo {
  const items: ResultadoCalculo['items'] = [];
  const porAmbiente: ResultadoCalculo['porAmbiente'] = [];
  const rubros = new Map<string, { precio: Dec; costo: Dec }>();
  const porPartida: ResultadoCalculo['porPartida'] = [];
  let precio = CERO;
  let costo = CERO;

  if (e.tipo === 'OBRA') {
    for (const a of e.ambientes) {
      let pa = CERO;
      let ca = CERO;
      for (const i of a.items) {
        const r = precioDeItem(i);
        items.push({ precio: texto(r.precio), costo: texto(r.costo) });
        pa = sumar(pa, r.precio);
        ca = sumar(ca, r.costo);
        const acum = rubros.get(i.rubroId) ?? { precio: CERO, costo: CERO };
        rubros.set(i.rubroId, {
          precio: sumar(acum.precio, r.precio),
          costo: sumar(acum.costo, r.costo),
        });
      }
      porAmbiente.push({ id: a.id, ...subtotal(pa, ca) });
      precio = sumar(precio, pa);
      costo = sumar(costo, ca);
    }
  } else {
    const ids = new Set(e.partidas.map((p) => p.id));
    for (const id of e.partidasIncluidas ?? [])
      if (!ids.has(id))
        throw new Error(`La partida ${id} no es del presupuesto`);
    const incluidas = e.partidasIncluidas ? new Set(e.partidasIncluidas) : ids;
    for (const p of e.partidas) {
      if (!incluidas.has(p.id)) continue;
      const pp = centavos(noNegativo(p.precio, 'precio'));
      const cp = centavos(noNegativo(p.costo, 'costo'));
      porPartida.push({ id: p.id, precio: texto(pp), costo: texto(cp) });
      precio = sumar(precio, pp);
      costo = sumar(costo, cp);
    }
  }

  const imprevistos = dividir(
    multiplicar(precio, noNegativo(e.pctImprevistos, 'pctImprevistos')),
    CIEN,
    2,
  );
  const sinIva = sumar(precio, imprevistos);
  const iva = e.iva
    ? dividir(multiplicar(sinIva, noNegativo(e.iva.porcentaje, 'iva')), CIEN, 2)
    : null;
  const margen = restar(sinIva, costo);

  return {
    items,
    porAmbiente,
    porRubro: [...rubros].map(([rubroId, r]) => ({
      rubroId,
      ...subtotal(r.precio, r.costo),
    })),
    porPartida,
    subtotal: texto(precio),
    imprevistos: texto(imprevistos),
    iva: iva ? texto(iva) : null,
    total: texto(iva ? sumar(sinIva, iva) : sinIva),
    costo: texto(costo),
    margen: texto(margen),
    margenPct: texto(pctSobre(margen, sinIva)),
  };
}

// ── Plan de cuotas (RF-10) ────────────────────────────────────────────────

export type DisparadorCuota =
  'AL_ACEPTAR' | 'FECHA' | 'HITO_CRONOGRAMA' | 'HITO_EVENTO' | 'RELATIVO';

export type CuotaCalculo = {
  numero: number;
  monto: string;
  disparadorTipo: DisparadorCuota;
};

export type ErrorPlan =
  | { codigo: 'SENA_REQUERIDA' }
  | { codigo: 'CUOTAS_NO_CORRELATIVAS' }
  | { codigo: 'PLAN_NO_SUMA_TOTAL'; suma: string; total: string };

/** CA-10.2 y CA-10.3: seña al aceptar, cuotas 1..n y suma igual al total. */
export function validarPlan(
  cuotas: CuotaCalculo[],
  total: string,
): ErrorPlan[] {
  const errores: ErrorPlan[] = [];
  const ordenadas = [...cuotas].sort((a, b) => a.numero - b.numero);
  if (
    ordenadas[0]?.numero !== 1 ||
    ordenadas[0].disparadorTipo !== 'AL_ACEPTAR'
  )
    errores.push({ codigo: 'SENA_REQUERIDA' });
  if (ordenadas.some((c, i) => c.numero !== i + 1))
    errores.push({ codigo: 'CUOTAS_NO_CORRELATIVAS' });
  const suma = cuotas.reduce((s, c) => sumar(s, dec(c.monto)), CERO);
  if (comparar(suma, dec(total)) !== 0)
    errores.push({
      codigo: 'PLAN_NO_SUMA_TOTAL',
      suma: texto(suma),
      total: texto(dec(total)),
    });
  return errores;
}

/**
 * Reparto proporcional del plan a un total nuevo (aceptación parcial,
 * CA-10.4): cada cuota al centavo y el ajuste en la última cuota con monto;
 * si el ajuste la dejara negativa, se descuenta de las anteriores.
 */
export function repartirPlan<C extends CuotaCalculo>(
  cuotas: C[],
  nuevoTotal: string,
): C[] {
  const original = cuotas.reduce((s, c) => sumar(s, dec(c.monto)), CERO);
  if (esCero(original)) throw new Error('El plan original suma cero');
  const total = centavos(dec(nuevoTotal));
  const montos = cuotas.map((c) =>
    centavos(dividir(multiplicar(dec(c.monto), total), original, 2)),
  );

  let ultima = -1;
  cuotas.forEach((c, i) => {
    if (!esCero(dec(c.monto))) ultima = i;
  });
  const otras = montos.reduce(
    (s, m, i) => (i === ultima ? s : sumar(s, m)),
    CERO,
  );
  let ajuste = restar(total, otras);
  // Si las demás ya superan el total, se les descuenta de atrás hacia adelante.
  for (let i = cuotas.length - 1; esNegativo(ajuste) && i >= 0; i--) {
    if (i === ultima || esCero(montos[i])) continue;
    const quitar =
      comparar(montos[i], { n: -ajuste.n, escala: ajuste.escala }) < 0
        ? montos[i]
        : { n: -ajuste.n, escala: ajuste.escala };
    montos[i] = restar(montos[i], quitar);
    ajuste = sumar(ajuste, quitar);
  }
  montos[ultima] = ajuste;

  return cuotas.map((c, i) => ({ ...c, monto: texto(montos[i]) }));
}
