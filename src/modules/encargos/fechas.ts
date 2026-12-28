// Spec 014: el día de Argentina (Const. VII), sin importar de cobros (N-067).
const FORMATO = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Argentina/Buenos_Aires',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** "AAAA-MM-DD" del instante en Argentina. */
export const diaEnArgentina = (ahora: Date): string => FORMATO.format(ahora);
