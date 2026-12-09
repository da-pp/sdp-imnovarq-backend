import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import {
  AMBIENTES_PARA_PRESUPUESTO,
  RELEVAMIENTO_PARA_FICHA,
} from './puertos.js';
import { RelevamientosController } from './relevamientos.controller.js';
import { RelevamientosService } from './relevamientos.service.js';

/** Spec 002, RF-5. Expone los puertos que consumen las specs 003 y 005. */
@Module({
  imports: [ArchivosModule],
  controllers: [RelevamientosController],
  providers: [
    RelevamientosService,
    { provide: RELEVAMIENTO_PARA_FICHA, useExisting: RelevamientosService },
    { provide: AMBIENTES_PARA_PRESUPUESTO, useExisting: RelevamientosService },
  ],
  exports: [RELEVAMIENTO_PARA_FICHA, AMBIENTES_PARA_PRESUPUESTO],
})
export class RelevamientosModule {}
