import { Module } from '@nestjs/common';
import { ProveedoresEstudioController } from './proveedores.controller.js';
import { ProveedoresService } from './proveedores.service.js';
import { ProveedoresPuertosModule } from './puertos/proveedores-puertos.module.js';

/**
 * Spec 014 (plan §4, RF-6): lista de proveedores del estudio, independiente y
 * reutilizable entre obras y encargos; no importa de encargos ni de
 * presupuestos (lo fija `encargos-proveedores-independiente.spec.ts`). El
 * controlador lleva un nombre único (N-056); presupuestos y encargos usan el
 * puerto PROVEEDORES de ProveedoresPuertosModule.
 */
@Module({
  imports: [ProveedoresPuertosModule],
  controllers: [ProveedoresEstudioController],
  providers: [ProveedoresService],
})
export class ProveedoresModule {}
