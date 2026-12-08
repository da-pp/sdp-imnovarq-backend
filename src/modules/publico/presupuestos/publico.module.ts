import { Module } from '@nestjs/common';
import { AceptacionService } from './aceptacion.service.js';
import { PublicoPresupuestosController } from './publico.controller.js';
import { PublicoService } from './publico.service.js';

/** Spec 003: el link público del presupuesto (RF-13 a RF-16). */
@Module({
  controllers: [PublicoPresupuestosController],
  providers: [PublicoService, AceptacionService],
  exports: [PublicoService, AceptacionService],
})
export class PublicoPresupuestosModule {}
