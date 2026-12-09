import { Module } from '@nestjs/common';
import { CambiosDeEstado } from './cambios.js';
import { PUERTOS_OBRAS } from './puertos/puertos.js';

/** Spec 005: obras, ficha técnica, checklist del cliente y su ciclo de vida. */
@Module({
  providers: [CambiosDeEstado, ...PUERTOS_OBRAS],
  exports: [CambiosDeEstado],
})
export class ObrasModule {}
