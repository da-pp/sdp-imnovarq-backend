import { hoyEnArgentina, masDias } from './fechas.js';

describe('Fechas del estudio', () => {
  it('el día es el de Argentina (UTC−3), no el de UTC', () => {
    // 01:30 UTC del 8 es todavía el 7 en Buenos Aires.
    expect(hoyEnArgentina(new Date('2026-12-08T01:30:00Z')).toISOString()).toBe(
      '2026-12-07T00:00:00.000Z',
    );
    expect(hoyEnArgentina(new Date('2026-12-08T03:30:00Z')).toISOString()).toBe(
      '2026-12-08T00:00:00.000Z',
    );
  });

  it('suma días sobre fechas sin hora', () => {
    expect(
      masDias(new Date('2026-12-30T00:00:00Z'), 3).toISOString().slice(0, 10),
    ).toBe('2027-01-02');
  });
});
