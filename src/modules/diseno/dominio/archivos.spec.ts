import { enVisor, limiteDe, puntoValido, tipoDeArchivo } from './archivos.js';

const L = { imagenMaxBytes: 25, modeloMaxBytes: 200 };

describe('archivos del diseño (CA-1.1b, CA-1.4)', () => {
  it.each([
    ['image/jpeg', 'IMAGEN', 25],
    ['image/png', 'IMAGEN', 25],
    ['image/webp', 'IMAGEN', 25],
    ['application/pdf', 'PDF', 25],
    ['image/vnd.dwg', 'MODELO', 200],
    ['image/vnd.dxf', 'MODELO', 200],
    ['application/vnd.sketchup.skp', 'MODELO', 200],
  ])('%s es %s con límite %i', (mime, tipo, limite) => {
    expect(tipoDeArchivo(mime)).toBe(tipo);
    expect(limiteDe(mime, L)).toBe(limite);
  });

  it('otros tipos no se admiten', () => {
    for (const m of ['image/gif', 'application/zip', 'text/plain'])
      expect([tipoDeArchivo(m), limiteDe(m, L)]).toEqual([null, null]);
  });

  it('imágenes y PDF van al visor; los modelos solo se descargan', () => {
    expect([enVisor('IMAGEN'), enVisor('PDF'), enVisor('MODELO')]).toEqual([
      true,
      true,
      false,
    ]);
  });
});

describe('punto de un marcador (CA-3.1)', () => {
  const img = { tipo: 'IMAGEN' as const, paginas: null };
  const pdf = { tipo: 'PDF' as const, paginas: 3 };
  it.each([
    [img, { x: 0, y: 0 }, true],
    [img, { x: 1, y: 1 }, true],
    [img, { x: 0.5, y: 1.2 }, false],
    [img, { x: -0.1, y: 0.5 }, false],
    [img, { x: 0.5, y: 0.5, pagina: 1 }, false],
    [pdf, { x: 0.5, y: 0.5, pagina: 2 }, true],
    [pdf, { x: 0.5, y: 0.5, pagina: 3 }, true],
    [pdf, { x: 0.5, y: 0.5, pagina: 4 }, false],
    [pdf, { x: 0.5, y: 0.5, pagina: 0 }, false],
    [pdf, { x: 0.5, y: 0.5 }, false],
    [{ tipo: 'MODELO' as const, paginas: null }, { x: 0.5, y: 0.5 }, false],
  ])('%o con %o → %s', (archivo, p, ok) => {
    expect(puntoValido(archivo, p)).toBe(ok);
  });
});
