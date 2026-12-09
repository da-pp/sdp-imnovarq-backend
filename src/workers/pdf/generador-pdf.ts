import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { chromium, type Browser } from 'playwright-core';

export type OpcionesPdf = {
  /** PDF generados a la vez (plan 003 §9: Chromium es pesado en el VPS). */
  concurrencia: number;
  /** Ejecutable de Chromium; sin ruta, el que instala Playwright (D-025). */
  rutaChromium?: string;
};

/**
 * Convierte HTML en PDF A4 con Chromium headless (spec 003, RF-12).
 * Reutiliza un solo navegador, limita la concurrencia y lo vuelve a abrir si
 * se cayó. El HTML debe traer todo embebido: los pedidos a la red se abortan.
 */
@Injectable()
export class GeneradorPdf implements OnModuleDestroy {
  private readonly log = new Logger(GeneradorPdf.name);
  private abriendo: Promise<Browser> | null = null;
  private enCurso = 0;
  private readonly espera: (() => void)[] = [];

  /** Ganchos para los tests. */
  alEmpezar?: () => void;
  alTerminar?: () => void;
  alPedir?: (url: string) => void;

  constructor(private readonly opciones: OpcionesPdf) {}

  async generar(html: string): Promise<Uint8Array> {
    await this.turno();
    this.alEmpezar?.();
    try {
      const navegador = await this.navegador();
      const contexto = await navegador.newContext({ javaScriptEnabled: false });
      try {
        await contexto.route(/^(?!data:)/, (ruta) => {
          this.alPedir?.(ruta.request().url());
          return ruta.abort();
        });
        const pagina = await contexto.newPage();
        await pagina.setContent(html, { waitUntil: 'load' });
        await pagina.evaluateHandle('document.fonts.ready').catch(() => null);
        return await pagina.pdf({
          format: 'A4',
          printBackground: true,
          preferCSSPageSize: true,
        });
      } finally {
        await contexto.close().catch(() => undefined);
      }
    } finally {
      this.alTerminar?.();
      this.liberar();
    }
  }

  /** El navegador compartido; lo abre (o lo reabre) si hace falta. */
  async navegador(): Promise<Browser> {
    const visto = this.abriendo;
    if (visto) {
      const actual = await visto.catch(() => null);
      if (actual?.isConnected()) return actual;
      // Otro pedido ya lo está reabriendo: esperar ese, no abrir un segundo.
      if (this.abriendo !== visto) return this.navegador();
    }
    const abriendo = chromium.launch({
      executablePath: this.opciones.rutaChromium,
    });
    this.abriendo = abriendo;
    const nuevo = await abriendo.catch((e: unknown) => {
      this.abriendo = null;
      throw e;
    });
    nuevo.on('disconnected', () => {
      // Al apagar la app (onModuleDestroy) ya no es el navegador vigente.
      if (this.abriendo === abriendo)
        this.log.warn('Chromium se cerró; se vuelve a abrir en el próximo PDF');
    });
    return nuevo;
  }

  async onModuleDestroy() {
    const actual = await this.abriendo?.catch(() => null);
    this.abriendo = null;
    await actual?.close().catch(() => undefined);
  }

  private async turno() {
    if (this.enCurso < this.opciones.concurrencia) {
      this.enCurso += 1;
      return;
    }
    // Quien libera pasa su lugar directamente al siguiente.
    await new Promise<void>((resolver) => this.espera.push(resolver));
  }

  private liberar() {
    const siguiente = this.espera.shift();
    if (siguiente) siguiente();
    else this.enCurso -= 1;
  }
}
