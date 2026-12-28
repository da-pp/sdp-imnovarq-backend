import { Module } from '@nestjs/common';
import { ProveedoresPuertosModule } from './puertos/proveedores-puertos.module.js';

/**
 * Spec 014 (plan §4, RF-6): lista de proveedores del estudio, independiente y
 * reutilizable entre obras y encargos; no importa de encargos ni de
 * presupuestos. El controlador (`ProveedoresEstudioController`, nombre único
 * por N-056), el servicio y el puerto PROVEEDORES llegan con T008.
 */
@Module({
  imports: [ProveedoresPuertosModule],
})
export class ProveedoresModule {}
