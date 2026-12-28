import { Module } from '@nestjs/common';
import { PROVEEDORES } from './proveedores.js';
import { ProveedoresReal } from './proveedores.real.js';

/**
 * Lo que proveedores cumple para presupuestos y encargos (plan 014 §4, §6.6):
 * ProveedoresReal como PROVEEDORES (`useExisting`). Solo depende de Prisma
 * (global), así PresupuestosModule y EncargosModule lo importan sin ciclos
 * (como CatalogoEstudioPuertosModule).
 */
@Module({
  providers: [
    ProveedoresReal,
    { provide: PROVEEDORES, useExisting: ProveedoresReal },
  ],
  exports: [PROVEEDORES],
})
export class ProveedoresPuertosModule {}
