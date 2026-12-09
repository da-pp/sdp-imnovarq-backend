// T038 · RNF "PDF en menos de 5 s en p95" (spec 003): `npm run bench:pdf`.
// Genera PDF de un presupuesto grande (varias páginas) con la plantilla
// Oscura y el mismo GeneradorPdf del worker, con su concurrencia limitada
// (PDF_CONCURRENCIA), mientras llegan pedidos de a varios. La latencia de
// cada PDF incluye la espera de su turno. Falla (código 1) si el p95 supera
// el umbral.
//
// Variables: BENCH_PDF (40), BENCH_SIMULTANEOS (4), PDF_CONCURRENCIA (2),
// BENCH_UMBRAL_MS (5000), CHROMIUM_RUTA.
import { pathToFileURL } from 'node:url';
import { GeneradorPdf } from '../../src/workers/pdf/generador-pdf.js';
import {
  plantillaOscura,
  type PresupuestoParaPdf,
} from '../../src/workers/pdf/plantillas/oscura.js';
import { percentil } from './login.js';

const TOTAL = Number(process.env.BENCH_PDF ?? 40);
const SIMULTANEOS = Number(process.env.BENCH_SIMULTANEOS ?? 4);
const CONCURRENCIA = Number(process.env.PDF_CONCURRENCIA ?? 2);
const UMBRAL_MS = Number(process.env.BENCH_UMBRAL_MS ?? 5000);

/** Un presupuesto de obra grande: 12 ambientes de 25 ítems y 20 cláusulas. */
export function presupuestoGrande(): PresupuestoParaPdf {
  return {
    numero: 'PRE-2026-0999',
    version: 3,
    emitidoEn: new Date('2026-12-08T15:00:00Z'),
    venceEn: new Date('2026-12-15T15:00:00Z'),
    cliente: 'Cliente de benchmark',
    objeto: 'Reforma integral de casa en dos plantas',
    direccion: 'Calle de prueba 1234, CABA',
    tipo: 'OBRA',
    moneda: 'ARS',
    ambientes: Array.from({ length: 12 }, (_, a) => ({
      nombre: `Ambiente ${a + 1}`,
      subtotal: '1250000.00',
      items: Array.from({ length: 25 }, (_, i) => ({
        descripcion: `Trabajo ${i + 1}: provisión y colocación con terminación prolija`,
        unidad: 'm²',
        cantidad: `${(i % 9) + 1}.5`,
        matACargoCliente: i % 7 === 0,
      })),
    })),
    partidas: [],
    renglones: {
      subtotal: '15000000.00',
      imprevistos: { porcentaje: '7', monto: '1050000.00' },
      iva: { porcentaje: '21', monto: '3370500.00' },
      total: '19420500.00',
    },
    cuotas: [
      { numero: 1, monto: '5826150.00', disparador: 'Al aceptar (seña)' },
      { numero: 2, monto: '6797175.00', disparador: 'Fin de demolición' },
      { numero: 3, monto: '6797175.00', disparador: 'Fin de obra' },
    ],
    clausulas: Array.from({ length: 20 }, (_, c) => ({
      titulo: `Cláusula ${c + 1}`,
      texto:
        'Los trabajos se realizan según lo descripto. Cualquier tarea no incluida se presupuesta aparte y se ejecuta con conformidad previa. '.repeat(
          3,
        ),
    })),
    firma: 'Arq. de benchmark',
  };
}

async function main() {
  const html = plantillaOscura(presupuestoGrande());
  const generador = new GeneradorPdf({
    concurrencia: CONCURRENCIA,
    rutaChromium: process.env.CHROMIUM_RUTA,
  });
  try {
    // Abrir Chromium no cuenta: pasa una vez por proceso.
    const muestra = await generador.generar(html);
    console.log(
      `PDF de muestra: ${(muestra.byteLength / 1024).toFixed(0)} KiB`,
    );

    const latencias: number[] = [];
    let siguiente = 0;
    const inicio = performance.now();
    const cliente = async () => {
      while (siguiente < TOTAL) {
        siguiente += 1;
        const t = performance.now();
        await generador.generar(html);
        latencias.push(performance.now() - t);
      }
    };
    await Promise.all(Array.from({ length: SIMULTANEOS }, cliente));
    const segundos = (performance.now() - inicio) / 1000;

    const p50 = percentil(latencias, 50);
    const p95 = percentil(latencias, 95);
    console.log(
      `${TOTAL} PDF, ${SIMULTANEOS} pedidos a la vez, concurrencia ${CONCURRENCIA}: ` +
        `p50 ${p50.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms, ` +
        `máx ${Math.max(...latencias).toFixed(0)} ms, ${(TOTAL / segundos).toFixed(1)} PDF/s`,
    );
    if (p95 > UMBRAL_MS) {
      console.error(`p95 ${p95.toFixed(0)} ms supera ${UMBRAL_MS} ms`);
      process.exitCode = 1;
    }
  } finally {
    await generador.onModuleDestroy();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
