/** Día del estudio (Argentina) como fecha sin hora, a medianoche UTC. */
export function hoyEnArgentina(ahora: Date): Date {
  const dia = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ahora);
  return new Date(`${dia}T00:00:00Z`);
}

export const masDias = (dia: Date, dias: number) =>
  new Date(dia.getTime() + dias * 86_400_000);

/** N-004: una cuota con fecha se habilita (y se recuerda) 3 días antes. */
export const DIAS_DE_ANTICIPO = 3;
