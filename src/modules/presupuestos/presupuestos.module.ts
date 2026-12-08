import { Global, Module } from '@nestjs/common';
import { PRESUPUESTOS_DE_CLIENTE } from '../../common/puertos.js';
import { RelevamientosModule } from '../relevamientos/relevamientos.module.js';
import { PlanController } from './plan/plan.controller.js';
import { PlanService } from './plan/plan.service.js';
import { VistasService } from './vistas/vistas.service.js';
import { ContenidoService } from './contenido.service.js';
import { PresupuestosController } from './presupuestos.controller.js';
import { PresupuestosService } from './presupuestos.service.js';

/**
 * Spec 003, RF-5 a RF-19. Provee PresupuestosDeClientePort a la ficha del
 * cliente (002/CA-2.1), en lugar de la implementación vacía.
 */
@Global()
@Module({
  imports: [RelevamientosModule],
  controllers: [PresupuestosController, PlanController],
  providers: [
    PresupuestosService,
    ContenidoService,
    PlanService,
    VistasService,
    { provide: PRESUPUESTOS_DE_CLIENTE, useExisting: PresupuestosService },
  ],
  exports: [PresupuestosService, PRESUPUESTOS_DE_CLIENTE],
})
export class PresupuestosModule {}
