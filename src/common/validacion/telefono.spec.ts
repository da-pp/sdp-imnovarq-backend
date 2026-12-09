import { aE164 } from './telefono.js';

describe('aE164', () => {
  it.each([
    ['+54 9 11 2233-4455', '+5491122334455'],
    ['+5491122334455', '+5491122334455'],
    ['011 2233-4455', '+541122334455'],
    ['+34 612 345 678', '+34612345678'],
  ])('%s → %s', (entrada, salida) => {
    expect(aE164(entrada)).toBe(salida);
  });

  it.each(['123', 'abc', ''])('%s no es un teléfono', (entrada) => {
    expect(aE164(entrada)).toBeNull();
  });
});
