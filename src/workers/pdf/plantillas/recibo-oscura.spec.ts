// T002 (spec 004, RF-5): recibo interno con la plantilla Oscura.
import { plantillaRecibo, type ReciboParaPdf } from './recibo-oscura.js';

const base: ReciboParaPdf = {
  numero: 'REC-2026-0007',
  emitidoEn: new Date('2026-12-08T15:00:00Z'),
  cliente: 'Ana Paz',
  obra: 'Reforma de baño · Av. Siempre Viva 742',
  concepto: 'Cuota 1 · Seña · Presupuesto PRE-2026-0003 v1',
  monto: '1250000.5',
  moneda: 'ARS',
  medio: 'TRANSFERENCIA',
  fechaAcreditacion: new Date('2026-12-07T12:00:00Z'),
  firma: 'Arq. Laura Gómez',
};

describe('Plantilla del recibo (RF-5)', () => {
  it('muestra la fecha de acreditación guardada (columna DATE) sin correrla un día', () => {
    const html = plantillaRecibo({
      ...base,
      fechaAcreditacion: new Date('2026-12-07T00:00:00Z'),
    });
    expect(html).toContain('07/12/2026');
    expect(html).not.toContain('06/12/2026');
  });

  it('lleva número, fecha, cliente, obra, concepto, monto, moneda y medio (CA-5.1)', () => {
    const html = plantillaRecibo(base);
    expect(html).toContain('REC-2026-0007');
    expect(html).toContain('Martes, 8 de diciembre 2026');
    expect(html).toContain('Ana Paz');
    expect(html).toContain('Reforma de baño · Av. Siempre Viva 742');
    expect(html).toContain('Cuota 1 · Seña · Presupuesto PRE-2026-0003 v1');
    expect(html).toContain('$ 1.250.000,50');
    expect(html).toContain('Transferencia');
    expect(html).toContain('07/12/2026');
  });

  it('dice que es un comprobante interno no fiscal (CA-5.2)', () => {
    expect(plantillaRecibo(base)).toContain(
      'Comprobante interno, no válido como factura.',
    );
  });

  it('en dólares, con su signo y sin convertir (CA-10.1)', () => {
    const html = plantillaRecibo({
      ...base,
      moneda: 'USD',
      monto: '800',
      medio: 'EFECTIVO',
    });
    expect(html).toContain('US$ 800,00');
    expect(html).toContain('Efectivo');
  });

  it('si reemplaza a uno anulado, lo menciona (CA-5.4)', () => {
    expect(plantillaRecibo({ ...base, reemplazaA: 'REC-2026-0006' })).toContain(
      'Reemplaza al recibo REC-2026-0006, anulado.',
    );
  });

  it('escapa los textos y solo embebe firmas PNG o JPG', () => {
    const html = plantillaRecibo({
      ...base,
      cliente: '<script>alert(1)</script>',
      firmaImagen: 'https://ejemplo.com/firma.png',
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<img class="firma-imagen"');
    expect(
      plantillaRecibo({ ...base, firmaImagen: 'data:image/png;base64,AAAA' }),
    ).toContain('<img class="firma-imagen" src="data:image/png;base64,AAAA"');
  });
});
