// Spec 007, CA-8.4: último día de bloqueo que ya cuenta.
import { hastaDe } from './bloqueos.js';

describe('Días de bloqueo que cuentan (CA-8.4)', () => {
  it('abierto: hasta ayer', () => {
    expect(hastaDe(null, '2027-03-03')).toBe('2027-03-02');
  });

  it('cerrado: hasta el día anterior al desbloqueo (hora argentina)', () => {
    // 02/03 a las 10 en Buenos Aires: cuenta hasta el 01/03.
    expect(hastaDe(new Date('2027-03-02T13:00:00Z'), '2027-03-10')).toBe(
      '2027-03-01',
    );
    // 01/03 a las 23 en Buenos Aires (ya 02/03 en UTC): cuenta hasta el 28/02.
    expect(hastaDe(new Date('2027-03-02T02:00:00Z'), '2027-03-10')).toBe(
      '2027-02-28',
    );
  });

  it('desbloqueado hoy: nunca más allá de ayer', () => {
    expect(hastaDe(new Date('2027-03-03T13:00:00Z'), '2027-03-03')).toBe(
      '2027-03-02',
    );
  });
});
