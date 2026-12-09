// T017 (spec 003, RF-12 y RF-14): el PDF del presupuesto.
// 1. Snapshot visual de la plantilla Oscura con datos fijos: la primera página
//    se rasteriza y se compara con una imagen de referencia por plataforma
//    (D-025). Sin referencia, en local se crea y el test falla para revisarla;
//    en el CI falta = error.
// 2. El PDF que descarga el cliente por el link sale de la vista Cliente:
//    ítems con cantidad y unidad, sin costos ni precios unitarios.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { extractText, getDocumentProxy, renderPageAsImage } from 'unpdf';
import { GeneradorPdf } from '../../src/workers/pdf/generador-pdf.js';
import {
  plantillaOscura,
  type PresupuestoParaPdf,
} from '../../src/workers/pdf/plantillas/oscura.js';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from '../e2e/apoyo/app-de-prueba.js';
import { apiPresupuestos } from '../e2e/apoyo/presupuestos.js';
import { type Sesion, sesionComo } from '../e2e/apoyo/sesion.js';

const REFERENCIAS = join(import.meta.dirname, 'referencias');
/** Proporción de píxeles distintos tolerada (antialias entre versiones). */
const TOLERANCIA = 0.005;

const textoPdf = async (pdf: Uint8Array) =>
  (
    await extractText(await getDocumentProxy(new Uint8Array(pdf)), {
      mergePages: true,
    })
  ).text;

const FIJO: PresupuestoParaPdf = {
  numero: 'PRE-2026-0001',
  version: 2,
  emitidoEn: new Date('2026-12-08T15:00:00Z'),
  venceEn: new Date('2026-12-15T15:00:00Z'),
  cliente: 'Ana Paz',
  objeto: 'Reforma integral baño y cocina',
  direccion: 'Av. Siempre Viva 742, CABA',
  tipo: 'OBRA',
  moneda: 'ARS',
  ambientes: [
    {
      nombre: 'Baño',
      subtotal: '2500000.00',
      items: [
        {
          descripcion: 'Demolición de revestimientos',
          unidad: 'm²',
          cantidad: '12.5',
        },
        {
          descripcion: 'Colocación de porcellanato',
          unidad: 'm²',
          cantidad: '12.5',
          matACargoCliente: true,
        },
      ],
    },
  ],
  partidas: [],
  renglones: {
    subtotal: '5370000.00',
    imprevistos: { porcentaje: '7', monto: '373000.00' },
    total: '5743000.00',
  },
  cuotas: [
    { numero: 1, monto: '2871500.00', disparador: 'Al aceptar (seña)' },
    { numero: 2, monto: '2871500.00', disparador: 'Fin de obra' },
  ],
  clausulas: [
    {
      titulo: 'Validez del presupuesto',
      texto: 'Validez del presupuesto: 7 días o a convenir.',
    },
  ],
  firma: 'Arq. Elena Innovarq',
};

describe('PDF del presupuesto (RF-12, RF-14)', () => {
  describe('snapshot visual de la plantilla Oscura', () => {
    let generador: GeneradorPdf;
    afterAll(() => generador?.onModuleDestroy());

    it('la primera página coincide con la referencia', async () => {
      generador = new GeneradorPdf({ concurrencia: 1 });
      const pdf = await generador.generar(plantillaOscura(FIJO));
      const imagen = await renderPageAsImage(new Uint8Array(pdf), 1, {
        canvasImport: () => import('@napi-rs/canvas'),
        scale: 1,
      });
      const actual = PNG.sync.read(Buffer.from(imagen));
      const archivo = join(REFERENCIAS, `oscura-obra-${process.platform}.png`);

      if (!existsSync(archivo)) {
        if (process.env.CI) throw new Error(`Falta la referencia ${archivo}`);
        mkdirSync(REFERENCIAS, { recursive: true });
        writeFileSync(archivo, PNG.sync.write(actual));
        throw new Error(
          `Referencia creada en ${archivo}: revisala y volvé a correr el test.`,
        );
      }

      const esperada = PNG.sync.read(readFileSync(archivo));
      expect([actual.width, actual.height]).toEqual([
        esperada.width,
        esperada.height,
      ]);
      const diferencia = new PNG({
        width: actual.width,
        height: actual.height,
      });
      const distintos = pixelmatch(
        actual.data,
        esperada.data,
        diferencia.data,
        actual.width,
        actual.height,
        {
          threshold: 0.1,
        },
      );
      if (distintos / (actual.width * actual.height) > TOLERANCIA) {
        writeFileSync(
          archivo.replace(/\.png$/, '.diferencia.png'),
          PNG.sync.write(diferencia),
        );
        writeFileSync(
          archivo.replace(/\.png$/, '.actual.png'),
          PNG.sync.write(actual),
        );
      }
      expect(distintos / (actual.width * actual.height)).toBeLessThanOrEqual(
        TOLERANCIA,
      );
    });
  });

  describe('PDF que descarga el cliente por el link (CA-14.4)', () => {
    let ctx: Contexto;
    let arq: Sesion;
    let api: ReturnType<typeof apiPresupuestos>;

    beforeAll(async () => {
      ctx = await crearAppDePrueba();
      arq = await sesionComo(ctx, 'ARQUITECTA');
      api = apiPresupuestos(ctx, arq);
    });
    afterAll(() => ctx?.cerrar());

    // T043 (CA-12.1): la firma que la Arquitecta subió en Mi perfil.
    it('lleva la imagen de la firma de la Arquitecta', async () => {
      const PNG = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
        'base64',
      );
      await ctx
        .http()
        .put('/api/v1/yo/firma')
        .set(arq.auth)
        .attach('archivo', PNG, {
          filename: 'firma.png',
          contentType: 'image/png',
        })
        .expect(200);
      const generador = ctx.app.get(GeneradorPdf);
      const original = generador.generar.bind(generador);
      const htmls: string[] = [];
      generador.generar = (html: string) => {
        htmls.push(html);
        return original(html);
      };
      try {
        const p = await api.obraLista();
        const { token } = await api.enviar(p.id);
        expect((await api.publico.pdf(token)).status).toBe(200);
      } finally {
        generador.generar = original;
      }
      expect(htmls.at(-1)).toContain(
        `<img class="firma-imagen" src="data:image/png;base64,${PNG.toString('base64')}"`,
      );
    });

    it('obra: ítems con cantidad y unidad, subtotales y total, sin costos ni precios unitarios', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      const res = await api.publico.pdf(token);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toContain(
        `${p.numero} v1.pdf`,
      );
      const texto = await textoPdf(res.body as Buffer);
      expect(texto).toContain('Demolición de revestimientos');
      expect(texto).toContain('10 m²');
      expect(texto).toContain('$ 1.000,00');
      // Costo MO 60 → 600 en total; precio unitario 100: no aparecen.
      expect(texto).not.toMatch(/\$ 60,00|\$ 600,00|\$ 100,00/);
    });

    it('encargo: cada partida con su precio global', async () => {
      const p = await api.encargoListo({ moneda: 'USD' });
      const { token } = await api.enviar(p.id);
      const texto = await textoPdf(
        (await api.publico.pdf(token)).body as Buffer,
      );
      expect(texto).toContain('Placares');
      expect(texto).toContain('US$ 2.000,00');
      expect(texto).toContain('US$ 6.000,00');
      expect(texto).not.toContain('US$ 1,00'); // costo de cada partida
    });

    it('el link de un presupuesto anulado no descarga el PDF', async () => {
      const p = await api.obraLista();
      const { token } = await api.enviar(p.id);
      await api.post(`/presupuestos/${p.id}/anular`, { motivo: 'x' });
      esProblema(
        await ctx.http().get(`/api/v1/publico/presupuestos/${token}/pdf`),
        409,
        'PRESUPUESTO_ANULADO',
      );
    });
  });
});
