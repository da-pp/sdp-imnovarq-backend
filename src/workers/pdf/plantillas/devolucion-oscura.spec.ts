// T036 (spec 005, N-017): constancia de devolución con la plantilla Oscura.
import { plantillaDevolucion } from './devolucion-oscura.js';

describe('Plantilla de la constancia de devolución (T036)', () => {
  const html = plantillaDevolucion({
    numero: 'DEV-2026-0001',
    emitidoEn: new Date('2026-12-09T15:00:00Z'),
    cliente: 'Ana <Paz>',
    obra: 'Reforma — Av. Cabildo 1234',
    monto: '1500.5',
    moneda: 'ARS',
    medio: 'TRANSFERENCIA',
    fecha: new Date('2026-12-09T00:00:00Z'),
    firma: 'Arq. Laura Gómez',
  });

  it('lleva número, cliente, obra, monto, medio y fecha', () => {
    expect(html).toContain('DEV-2026-0001');
    expect(html).toContain('Ana &lt;Paz&gt;');
    expect(html).toContain('Reforma — Av. Cabildo 1234');
    expect(html).toContain('$ 1.500,50');
    expect(html).toContain('Transferencia');
    expect(html).toContain('09/12/2026');
  });

  it('dice que es un comprobante interno no fiscal', () => {
    expect(html).toContain('no válido como factura');
  });
});
