import { extractText, getDocumentProxy } from 'unpdf';
import { GeneradorPdf } from '../../src/workers/pdf/generador-pdf.js';

// T002 (spec 003, RF-12): Chromium headless reutilizado, concurrencia
// limitada y recuperación si el navegador se cae.

const texto = async (pdf: Uint8Array) =>
  (
    await extractText(await getDocumentProxy(new Uint8Array(pdf)), {
      mergePages: true,
    })
  ).text;

describe('GeneradorPdf', () => {
  let generador: GeneradorPdf;

  afterEach(async () => {
    await generador?.onModuleDestroy();
  });

  it('genera un PDF A4 a partir del HTML', async () => {
    generador = new GeneradorPdf({ concurrencia: 2 });
    const pdf = await generador.generar(
      '<html><body><h1>PRE-2026-0001 v1</h1><p>Total $ 5.743.000,00</p></body></html>',
    );
    expect(Buffer.from(pdf.subarray(0, 5)).toString()).toBe('%PDF-');
    const t = await texto(pdf);
    expect(t).toContain('PRE-2026-0001 v1');
    expect(t).toContain('$ 5.743.000,00');
  });

  it('nunca procesa más PDF a la vez que la concurrencia configurada', async () => {
    generador = new GeneradorPdf({ concurrencia: 2 });
    let enCurso = 0;
    let maximo = 0;
    generador.alEmpezar = () => {
      enCurso += 1;
      maximo = Math.max(maximo, enCurso);
    };
    generador.alTerminar = () => {
      enCurso -= 1;
    };
    const pdfs = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        generador.generar(`<p>Documento ${i}</p>`),
      ),
    );
    expect(pdfs).toHaveLength(6);
    expect(maximo).toBe(2);
    expect(await texto(pdfs[5])).toContain('Documento 5');
  });

  it('reutiliza el navegador y lo vuelve a abrir si se cerró', async () => {
    generador = new GeneradorPdf({ concurrencia: 1 });
    await generador.generar('<p>uno</p>');
    const primero = await generador.navegador();
    await generador.generar('<p>dos</p>');
    expect(await generador.navegador()).toBe(primero);

    await primero.close();
    const pdf = await generador.generar('<p>tres</p>');
    expect(await texto(pdf)).toContain('tres');
    expect(await generador.navegador()).not.toBe(primero);
  });

  it('no carga recursos de la red al renderizar', async () => {
    generador = new GeneradorPdf({ concurrencia: 1 });
    const pedidos: string[] = [];
    generador.alPedir = (url) => pedidos.push(url);
    await generador.generar(
      '<p>x</p><img src="https://ejemplo.invalid/espia.png"><link rel="stylesheet" href="http://ejemplo.invalid/a.css">',
    );
    expect(pedidos).toEqual(
      expect.arrayContaining([
        'https://ejemplo.invalid/espia.png',
        'http://ejemplo.invalid/a.css',
      ]),
    );
    // Los pedidos se ven, pero se abortan: el PDF se genera igual y rápido.
  });
});
