import { Module } from '@nestjs/common';
import { APROBACION_COMPRA_CLIENTE } from '../materiales/puertos/puertos.js';
import { CUENTA_CLIENTE } from '../obras/puertos/puertos.js';
import { ParametrosGastosCliente } from './parametros.js';
import { CuentaClienteReal } from './puertos/cuenta-cliente.real.js';

const PROVIDERS = [
  ParametrosGastosCliente,
  CuentaClienteReal,
  { provide: APROBACION_COMPRA_CLIENTE, useExisting: CuentaClienteReal },
  { provide: CUENTA_CLIENTE, useExisting: CuentaClienteReal },
];

/**
 * Lo que la 012 cumple para otras specs (plan §4, §6.6): CuentaClienteReal
 * como APROBACION_COMPRA_CLIENTE (009, N-052) y CUENTA_CLIENTE (005, N-053).
 * Solo depende de Prisma, la configuración, el outbox y la auditoría
 * (globales), así MaterialesModule y ObrasModule lo importan sin ciclos (como
 * TareasPuertosModule).
 */
@Module({
  providers: PROVIDERS,
  exports: [ParametrosGastosCliente, APROBACION_COMPRA_CLIENTE, CUENTA_CLIENTE],
})
export class GastosClientePuertosModule {}
