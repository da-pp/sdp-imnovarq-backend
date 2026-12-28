import { Module } from '@nestjs/common';

/**
 * Lo que proveedores cumple para presupuestos y encargos (plan 014 §4, §6.6).
 * T008 suma `ProveedoresReal` y exporta PROVEEDORES (`useExisting`). Solo
 * depende de Prisma (global), así PresupuestosModule y EncargosModule lo
 * importan sin ciclos (como CatalogoEstudioPuertosModule).
 */
@Module({})
export class ProveedoresPuertosModule {}
