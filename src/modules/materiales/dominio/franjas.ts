// Spec 009 CA-6.3 (H6): la franja de entrega contra los horarios permitidos de
// la ficha técnica (005). Sin horarios cargados no restringe. Puro.
import { diaSemana } from '../../cronograma/motor/calendario.js';

export type HorarioPermitido = {
  dias: readonly string[];
  desde: string;
  hasta: string;
};

export type Ventana = { desde: string; hasta: string };

/** Ventanas del día de la semana de `fecha`, unidas si se tocan o se pisan. */
export function franjasDelDia(
  fecha: string,
  horarios: readonly HorarioPermitido[] | null,
): Ventana[] {
  const dia = diaSemana(fecha);
  const del = (horarios ?? [])
    .filter((h) => h.dias.includes(dia))
    .map((h) => ({ desde: h.desde, hasta: h.hasta }))
    .sort((a, b) => a.desde.localeCompare(b.desde));
  const unidas: Ventana[] = [];
  for (const v of del) {
    const ultima = unidas.at(-1);
    if (ultima && v.desde <= ultima.hasta) {
      if (v.hasta > ultima.hasta) ultima.hasta = v.hasta;
    } else unidas.push({ ...v });
  }
  return unidas;
}

export function dentroDelReglamento(
  fecha: string,
  desde: string,
  hasta: string,
  horarios: readonly HorarioPermitido[] | null,
): boolean {
  if (!horarios || horarios.length === 0) return true;
  return franjasDelDia(fecha, horarios).some(
    (v) => v.desde <= desde && hasta <= v.hasta,
  );
}
