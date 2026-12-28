// Spec 013 (CA-2.2, CA-5.1b, H12): cuándo el barrido horario recuerda una
// selección, avisa que venció o recuerda una visita de compras. Una sola vez
// cada uno (marca en null); prorrogar o modificar vuelve nula la marca. Puro.
import type {
  EstadoSeleccion,
  EstadoVisitaCompras,
} from '../../../generated/prisma/enums.js';
import { type Dia, sumarDias } from '../../cronograma/motor/calendario.js';

const DIA_MS = 24 * 60 * 60 * 1000;

export type SeleccionParaRecordar = {
  estado: EstadoSeleccion;
  /** Día "AAAA-MM-DD" (columna DATE). */
  fechaLimite: Dia;
  recordatorioEnviadoEn: Date | null;
  vencimientoAvisadoEn: Date | null;
};

/** `hoy` es el día de Argentina. Vence al terminar el día de la fecha límite. */
export const estaVencida = (fechaLimite: Dia, hoy: Dia) => hoy > fechaLimite;

/** ABIERTA, sin marca y `fechaLimite − dias ≤ hoy ≤ fechaLimite`. */
export function debeRecordarSeleccion(
  s: SeleccionParaRecordar,
  hoy: Dia,
  dias: number,
): boolean {
  if (s.estado !== 'ABIERTA' || s.recordatorioEnviadoEn) return false;
  return sumarDias(s.fechaLimite, -dias) <= hoy && hoy <= s.fechaLimite;
}

/** ABIERTA, sin marca y ya vencida (H4: se puede elegir igual). */
export function debeAvisarVencida(s: SeleccionParaRecordar, hoy: Dia): boolean {
  if (s.estado !== 'ABIERTA' || s.vencimientoAvisadoEn) return false;
  return estaVencida(s.fechaLimite, hoy);
}

export type VisitaParaRecordar = {
  estado: EstadoVisitaCompras;
  inicio: Date;
  programadaEn: Date;
  recordatorioEnviadoEn: Date | null;
};

/**
 * AGENDADA, sin marca, `inicio − 24 h ≤ ahora < inicio` y programada con más
 * de 24 h de anticipación: como `recordatorio.processor.ts` de la 002, no
 * recuerda si falta menos de un día al agendarla.
 */
export function debeRecordarVisita(
  v: VisitaParaRecordar,
  ahora: Date,
): boolean {
  if (v.estado !== 'AGENDADA' || v.recordatorioEnviadoEn) return false;
  const inicio = v.inicio.getTime();
  const t = ahora.getTime();
  return (
    inicio - DIA_MS <= t &&
    t < inicio &&
    inicio - v.programadaEn.getTime() > DIA_MS
  );
}
