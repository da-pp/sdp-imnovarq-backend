import type { TipoInmueble } from '../../../generated/prisma/enums.js';

const NOMBRE_TIPO: Record<TipoInmueble, string> = {
  CASA: 'Casa',
  DEPARTAMENTO: 'Departamento',
  OFICINA: 'Oficina',
  LOCAL: 'Local',
};

/**
 * CA-1.1: "<tipo> <barrio o calle>", por ejemplo "Casa Belgrano". El barrio
 * es lo que sigue a la última coma de la dirección; si no hay, la calle sin
 * la altura. Es editable (PATCH /obras/{id}).
 */
export function nombrePorDefecto(
  tipo: TipoInmueble | null | undefined,
  direccion: string,
): string {
  const partes = direccion
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const lugar =
    partes.length > 1
      ? partes.at(-1)!
      : (partes[0] ?? '').replace(/\s+\d.*$/, '').trim();
  return `${tipo ? NOMBRE_TIPO[tipo] : 'Obra'} ${lugar}`.trim();
}

type Ambiente = { tipo: string | null; nombre: string | null };
export type ItemBase = { ambiente: string; concepto: string };

const ARTEFACTOS_COCINA = ['Heladera', 'Horno', 'Microondas', 'Extractor'];
const ARTEFACTOS_LAVADERO = ['Lavarropas', 'Calefón'];

const esCocina = (a: Ambiente) =>
  a.tipo === 'COCINA' || /cocina/i.test(a.nombre ?? '');
const esLavadero = (a: Ambiente) => /lavadero/i.test(a.nombre ?? '');

/**
 * CA-4.1 (N-015): checklist inicial por ambiente con los artefactos de la
 * spec. Cocina: heladera, horno, microondas, extractor; lavadero: lavarropas y
 * calefón (si no hay lavadero, van en la cocina). La Arquitecta agrega,
 * quita y edita después.
 */
export function itemsBase(ambientes: Ambiente[]): ItemBase[] {
  const usados = new Map<string, number>();
  const nombre = (a: Ambiente, porDefecto: string) => {
    const base = a.nombre?.trim() || porDefecto;
    const n = (usados.get(base) ?? 0) + 1;
    usados.set(base, n);
    return n === 1 ? base : `${base} ${n}`;
  };
  const hayLavadero = ambientes.some(esLavadero);
  const items: ItemBase[] = [];
  for (const a of ambientes) {
    if (esLavadero(a)) {
      const amb = nombre(a, 'Lavadero');
      items.push(
        ...ARTEFACTOS_LAVADERO.map((concepto) => ({ ambiente: amb, concepto })),
      );
    } else if (esCocina(a)) {
      const amb = nombre(a, 'Cocina');
      const artefactos = hayLavadero
        ? ARTEFACTOS_COCINA
        : [...ARTEFACTOS_COCINA, ...ARTEFACTOS_LAVADERO];
      items.push(
        ...artefactos.map((concepto) => ({ ambiente: amb, concepto })),
      );
    }
  }
  return items;
}
