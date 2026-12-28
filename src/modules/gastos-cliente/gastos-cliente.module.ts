import { Module } from '@nestjs/common';
import { GastosClientePuertosModule } from './gastos-cliente-puertos.module.js';

/**
 * Spec 012 (plan §4): cuenta del cliente por obra y moneda, solicitudes de
 * aprobación, gastos con o sin ticket, pagos y depósitos con el circuito de la
 * 004 y devoluciones. Los controladores, servicios y consumidores llegan con
 * T008 a T011.
 */
@Module({
  imports: [GastosClientePuertosModule],
})
export class GastosClienteModule {}
