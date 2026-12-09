import { Module } from '@nestjs/common';
import { ClientesModule } from '../../clientes/clientes.module.js';
import { PartidasPendientesController } from '../../presupuestos/partidas/partidas-pendientes.controller.js';
import { PartidasPendientesService } from '../../presupuestos/partidas/partidas-pendientes.service.js';
import { AceptacionService } from './aceptacion.service.js';
import { PublicoPresupuestosController } from './publico.controller.js';
import { PublicoService } from './publico.service.js';

/**
 * Spec 003: el link público del presupuesto (RF-13 a RF-16) y la aceptación
 * posterior de partidas desde el portal (RF-19), que comparte el registro de
 * aceptación. Va aparte de PresupuestosModule, del que depende.
 */
@Module({
  imports: [ClientesModule],
  controllers: [PublicoPresupuestosController, PartidasPendientesController],
  providers: [PublicoService, AceptacionService, PartidasPendientesService],
  exports: [PublicoService, AceptacionService],
})
export class PublicoPresupuestosModule {}
