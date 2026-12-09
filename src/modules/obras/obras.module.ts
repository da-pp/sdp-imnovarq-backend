import { Module } from '@nestjs/common';
import { CambiosDeEstado } from './cambios.js';
import { CreacionObras } from './creacion/creacion.service.js';
import { ParametrosObras } from './parametros.js';
import { PUERTOS_OBRAS } from './puertos/puertos.js';

/** Spec 005: obras, ficha técnica, checklist del cliente y su ciclo de vida. */
@Module({
  providers: [
    CambiosDeEstado,
    ParametrosObras,
    CreacionObras,
    ...PUERTOS_OBRAS,
  ],
  exports: [CambiosDeEstado],
})
export class ObrasModule {}
