import { sumarDias } from './sena.js';

describe('sumarDias', () => {
  it('cruza el fin de año y no depende del huso horario', () => {
    expect(sumarDias('2026-12-08', 25).toISOString().slice(0, 10)).toBe(
      '2027-01-02',
    );
    expect(sumarDias('2028-02-28', 1).toISOString().slice(0, 10)).toBe(
      '2028-02-29',
    );
  });
});
