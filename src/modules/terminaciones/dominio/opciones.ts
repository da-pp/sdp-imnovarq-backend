// Spec 013 (CA-1.1, H2, H6): forma de las opciones de una selección. Puro; la
// existencia del producto y de la foto la miran el servicio y el puerto.
import { dec } from '../../presupuestos/dominio/decimal.js';

export type OpcionPedida = {
  titulo?: string;
  fotoId?: string;
  link?: string;
  precioOrientativo?: string;
  medidas?: string;
  notas?: string;
  recomendada: boolean;
  productoId?: string;
  cantidad?: string;
};

export type ResultadoOpciones = { ok: true } | { ok: false; motivo: string };

const presente = (v: string | undefined) => v !== undefined && v.trim() !== '';

function positiva(v: string): boolean {
  try {
    return dec(v).n > 0n;
  } catch {
    return false;
  }
}

/** Problema de una opción, o null si está bien. */
function problema(o: OpcionPedida): string | null {
  if (presente(o.productoId)) {
    if (!presente(o.cantidad) || !positiva(o.cantidad!))
      return 'del catálogo necesita una cantidad mayor que cero';
    if (presente(o.fotoId) || presente(o.link) || presente(o.precioOrientativo))
      return 'del catálogo no lleva foto, link ni precio orientativo';
    return null;
  }
  if (!presente(o.titulo)) return 'necesita un título';
  if (!presente(o.fotoId) && !presente(o.link))
    return 'necesita una foto o un link';
  if (presente(o.cantidad)) return 'libre no lleva cantidad';
  return null;
}

/** De 2 a 4 opciones, a lo sumo una recomendada; libres o del catálogo. */
export function validarOpciones(
  opciones: readonly OpcionPedida[],
): ResultadoOpciones {
  if (opciones.length < 2 || opciones.length > 4)
    return { ok: false, motivo: 'Una selección lleva de 2 a 4 opciones' };
  if (opciones.filter((o) => o.recomendada).length > 1)
    return { ok: false, motivo: 'Solo una opción puede ser la recomendada' };
  for (const [i, o] of opciones.entries()) {
    const p = problema(o);
    if (p) return { ok: false, motivo: `La opción ${i + 1} ${p}` };
  }
  return { ok: true };
}
