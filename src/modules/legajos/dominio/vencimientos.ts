// Spec 010, RF-3 (CA-3.1, H16): qué aviso de vencimiento corresponde hoy. Puro.

export type AvisoVencimiento = 'D30' | 'D15' | 'DIA' | 'VENCIDO';

/** Marcas del documento (`aviso_30_en`, `aviso_15_en`, `aviso_dia_en`, `aviso_vencido_en`). */
export type MarcasAviso = {
  d30: boolean;
  d15: boolean;
  dia: boolean;
  vencido: boolean;
};

const ORDEN: readonly AvisoVencimiento[] = ['D30', 'D15', 'DIA', 'VENCIDO'];
const MARCA: Record<AvisoVencimiento, keyof MarcasAviso> = {
  D30: 'd30',
  D15: 'd15',
  DIA: 'dia',
  VENCIDO: 'vencido',
};

const aDia = (f: string) => {
  const [a, m, d] = f.split('-').map(Number);
  return Date.UTC(a, m - 1, d) / 86_400_000;
};

/**
 * Aviso que toca mandar hoy, o null. `dias`: días de anticipación de mayor a
 * menor (`LEGAJOS_DIAS_AVISO`); el primero es 'D30' y el segundo 'D15' (las
 * columnas de marca). Si se perdió un día, devuelve solo el más cercano; si
 * ese o uno posterior ya está marcado, null (idempotente).
 */
export function avisoQueCorresponde(
  vencimiento: string,
  hoy: string,
  marcas: MarcasAviso,
  dias: readonly number[] = [30, 15],
): AvisoVencimiento | null {
  const faltan = aDia(vencimiento) - aDia(hoy);
  let aviso: AvisoVencimiento | null = null;
  if (faltan < 0) aviso = 'VENCIDO';
  else if (faltan === 0) aviso = 'DIA';
  else {
    const anticipos = [...dias].sort((a, b) => b - a).slice(0, 2);
    for (const [i, d] of anticipos.entries())
      if (faltan <= d) aviso = i === 0 ? 'D30' : 'D15';
  }
  if (aviso === null) return null;
  const desde = ORDEN.indexOf(aviso);
  return ORDEN.slice(desde).some((a) => marcas[MARCA[a]]) ? null : aviso;
}

/** Marcas que deja un aviso: él y los anteriores (días perdidos, H16). */
export function aMarcar(aviso: AvisoVencimiento): AvisoVencimiento[] {
  return ORDEN.slice(0, ORDEN.indexOf(aviso) + 1);
}
