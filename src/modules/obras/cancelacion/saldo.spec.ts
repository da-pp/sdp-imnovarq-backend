import { saldoDeCancelacion, sentido } from './saldo.js';

describe('saldo de cancelación por moneda (CA-7.2)', () => {
  it('cobró más de lo que se usó: hay que devolver', () => {
    const s = saldoDeCancelacion({
      cobrado: '1000000.00',
      ejecutado: '600000.50',
      comprometido: '150000',
      gastos: '20000.25',
    });
    expect(s).toBe('229999.25');
    expect(sentido(s)).toBe('DEVOLVER');
  });

  it('se usó más de lo cobrado: queda un cobro final', () => {
    const s = saldoDeCancelacion({
      cobrado: '300000',
      ejecutado: '280000',
      comprometido: '50000',
      gastos: '0',
    });
    expect(s).toBe('-30000.00');
    expect(sentido(s)).toBe('COBRAR');
  });

  it('exacto, sin errores de coma flotante', () => {
    const s = saldoDeCancelacion({
      cobrado: '0.30',
      ejecutado: '0.10',
      comprometido: '0.20',
      gastos: '0',
    });
    expect(s).toBe('0.00');
    expect(sentido(s)).toBe('SALDADO');
  });
});
