import { Module } from '@nestjs/common';
import { ParametrosGastosCliente } from './parametros.js';

const PROVIDERS = [ParametrosGastosCliente];

/**
 * Lo que la 012 cumple para otras specs (plan §4). T012 suma `CuentaClienteReal`
 * y exporta APROBACION_COMPRA_CLIENTE (009) y CUENTA_CLIENTE (005). Solo
 * depende de Prisma, la configuración, el outbox y la auditoría (globales), así
 * MaterialesModule y ObrasModule lo importan sin ciclos (como
 * TareasPuertosModule).
 */
@Module({ providers: PROVIDERS, exports: PROVIDERS })
export class GastosClientePuertosModule {}
