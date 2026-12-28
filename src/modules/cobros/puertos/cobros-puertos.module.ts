import { Module } from '@nestjs/common';
import { CUOTAS_PRESUPUESTO } from './cuotas-presupuesto.js';
import { CuotasPresupuestoReal } from './cuotas-presupuesto.real.js';

/**
 * Lo que cobros cumple para encargos (plan 014 §4, §6.6): CuotasPresupuestoReal
 * como CUOTAS_PRESUPUESTO (`useExisting`), solo lectura. Solo depende de
 * Prisma (global), así EncargosModule lo importa sin ciclos.
 */
@Module({
  providers: [
    CuotasPresupuestoReal,
    { provide: CUOTAS_PRESUPUESTO, useExisting: CuotasPresupuestoReal },
  ],
  exports: [CUOTAS_PRESUPUESTO],
})
export class CobrosPuertosModule {}
