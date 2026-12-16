import { debeRecordar, referencia } from './recordatorio.js';

const h = (horas: number) => new Date(Date.UTC(2027, 0, 1) + horas * 3_600_000);
const v = (o: Partial<Parameters<typeof debeRecordar>[0]> = {}) => ({
  publicadaEn: h(0),
  listaParaAprobarEn: null,
  respuestaClienteEn: null,
  recordatorioEnviadoEn: null,
  ...o,
});

describe('recordatorio de 3 días corridos (CA-6.5)', () => {
  it('2 días y 23 horas no; 3 días sí', () => {
    expect(debeRecordar(v(), h(71), 3)).toBe(false);
    expect(debeRecordar(v(), h(72), 3)).toBe(true);
  });

  it('cuenta desde lo último entre publicada y lista para aprobar', () => {
    const x = v({ listaParaAprobarEn: h(48) });
    expect(referencia(x)).toEqual(h(48));
    expect(debeRecordar(x, h(100), 3)).toBe(false);
    expect(debeRecordar(x, h(120), 3)).toBe(true);
  });

  it('si el cliente respondió después de la referencia, no se recuerda', () => {
    expect(debeRecordar(v({ respuestaClienteEn: h(10) }), h(200), 3)).toBe(
      false,
    );
  });

  it('una respuesta anterior a marcarla lista no cuenta', () => {
    const x = v({ respuestaClienteEn: h(10), listaParaAprobarEn: h(20) });
    expect(debeRecordar(x, h(92), 3)).toBe(true);
  });

  it('una sola vez por versión; sin publicar, nunca', () => {
    expect(debeRecordar(v({ recordatorioEnviadoEn: h(72) }), h(500), 3)).toBe(
      false,
    );
    expect(debeRecordar(v({ publicadaEn: null }), h(500), 3)).toBe(false);
  });
});
