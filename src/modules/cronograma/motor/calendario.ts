/**
 * Calendario de obra (spec 006, RF-2): qué turnos hay cada día para la obra
 * y para una tarea. Funciones puras: fechas como días "AAAA-MM-DD" con
 * aritmética UTC, sin zona horaria (el "hoy" lo da hoyEnArgentina).
 */

export type Dia = string;
export type Turno = 'M' | 'T' | 'S';
export type Modalidad = 'TURNO_MANANA' | 'TURNO_TARDE' | 'DIA_COMPLETO';
export type DiaSemana = 'LUN' | 'MAR' | 'MIE' | 'JUE' | 'VIE' | 'SAB' | 'DOM';

/** Franja de la ficha técnica (005): días y horario "HH:MM". */
export type Franja = {
  dias: readonly DiaSemana[];
  desde: string;
  hasta: string;
};

export type Calendario = {
  feriados: ReadonlySet<Dia>;
  /** Tramos sin obra, inclusive (una suspensión). */
  bloqueos?: readonly { desde: Dia; hasta: Dia }[];
  /** Horarios permitidos de la ficha; null = sin restricción. */
  permitidas: readonly Franja[] | null;
  /** Franjas en que se permite ruido; null = sin restricción, [] = nunca. */
  ruido: readonly Franja[] | null;
};

/** CA-2.2 y CA-2.4: turnos fijos, no configurables. */
export const TURNOS: Record<Turno, { desde: string; hasta: string }> = {
  M: { desde: '08:00', hasta: '12:00' },
  T: { desde: '14:00', hasta: '18:00' },
  S: { desde: '08:00', hasta: '13:00' },
};

export const HORAS_TURNO: Record<Turno, number> = { M: 4, T: 4, S: 5 };

/** Orden dentro del día: la mañana (o el sábado) antes que la tarde. */
export const ORDEN_TURNO: Record<Turno, number> = { M: 0, S: 0, T: 1 };

const SEMANA: readonly DiaSemana[] = [
  'DOM',
  'LUN',
  'MAR',
  'MIE',
  'JUE',
  'VIE',
  'SAB',
];

const aFecha = (d: Dia) => new Date(`${d}T00:00:00Z`);

export function diaSemana(d: Dia): DiaSemana {
  return SEMANA[aFecha(d).getUTCDay()];
}

export function sumarDias(d: Dia, n: number): Dia {
  const f = aFecha(d);
  f.setUTCDate(f.getUTCDate() + n);
  return f.toISOString().slice(0, 10);
}

const contiene = (franjas: readonly Franja[], d: DiaSemana, t: Turno) =>
  franjas.some(
    (f) =>
      f.dias.includes(d) &&
      f.desde <= TURNOS[t].desde &&
      TURNOS[t].hasta <= f.hasta,
  );

/**
 * Turnos de la obra ese día: lunes a viernes mañana y tarde, sábado su único
 * turno; ninguno en domingos, feriados y tramos bloqueados. Los horarios
 * permitidos dejan solo los turnos que contienen enteros (CA-2.3).
 */
export function turnosDelDia(d: Dia, cal: Calendario): Turno[] {
  const s = diaSemana(d);
  if (s === 'DOM' || cal.feriados.has(d)) return [];
  if (cal.bloqueos?.some((b) => b.desde <= d && d <= b.hasta)) return [];
  const base: Turno[] = s === 'SAB' ? ['S'] : ['M', 'T'];
  const permitidas = cal.permitidas;
  return permitidas ? base.filter((t) => contiene(permitidas, s, t)) : base;
}

const DE_MODALIDAD: Record<Modalidad, ReadonlySet<Turno>> = {
  TURNO_MANANA: new Set(['M', 'S']),
  TURNO_TARDE: new Set(['T']),
  DIA_COMPLETO: new Set(['M', 'T', 'S']),
};

/**
 * Turnos de una tarea ese día (CA-1.5, CA-1.6, CA-1.7): los de la obra que
 * corresponden a su modalidad y, si es ruidosa, que caen en una franja de
 * ruido.
 */
export function turnosDeTarea(
  d: Dia,
  cal: Calendario,
  modalidad: Modalidad,
  ruidosa: boolean,
): Turno[] {
  const s = diaSemana(d);
  const ruido = cal.ruido;
  return turnosDelDia(d, cal).filter(
    (t) =>
      DE_MODALIDAD[modalidad].has(t) &&
      (!ruidosa || ruido === null || contiene(ruido, s, t)),
  );
}

/** Hay obra ese día (al menos un turno). */
export const esDiaDeObra = (d: Dia, cal: Calendario) =>
  turnosDelDia(d, cal).length > 0;
