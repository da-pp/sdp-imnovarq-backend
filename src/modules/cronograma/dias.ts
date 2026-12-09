import type { Dia } from './motor/calendario.js';

/** Columna DATE (medianoche UTC) ↔ día "AAAA-MM-DD". */
export const aDia = (d: Date): Dia => d.toISOString().slice(0, 10);
export const aDiaONull = (d: Date | null | undefined): Dia | null =>
  d ? aDia(d) : null;
export const aFecha = (d: Dia): Date => new Date(`${d}T00:00:00Z`);
