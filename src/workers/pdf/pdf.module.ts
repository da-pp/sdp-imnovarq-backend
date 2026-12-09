import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ConfigTipada } from '../../config/configuracion.module.js';
import { GeneradorPdf } from './generador-pdf.js';

/**
 * PDF con Chromium headless (spec 003, D-025). Chromium se abre recién con el
 * primer PDF. La cola de BullMQ que lo usa (envío y constancias) llega con T026.
 */
@Module({
  providers: [
    {
      provide: GeneradorPdf,
      inject: [ConfigService],
      useFactory: (config: ConfigTipada) =>
        new GeneradorPdf({
          concurrencia: config.get('PDF_CONCURRENCIA'),
          rutaChromium: config.get('CHROMIUM_RUTA'),
        }),
    },
  ],
  exports: [GeneradorPdf],
})
export class PdfModule {}
