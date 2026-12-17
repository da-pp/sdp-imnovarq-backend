import { Module } from '@nestjs/common';
import { DISENO_CERRADO } from '../obras/puertos/puertos.js';
import { DisenoCerradoReal } from './puertos/implementaciones.js';

const PROVIDERS = [{ provide: DISENO_CERRADO, useClass: DisenoCerradoReal }];

/**
 * Implementaciones reales de los puertos que la 008 cumple para otras specs:
 * DISENO_CERRADO (005). Solo depende de Prisma (global), así ObrasModule lo
 * importa sin ciclos (como TareasPuertosModule).
 */
@Module({ providers: PROVIDERS, exports: PROVIDERS.map((p) => p.provide) })
export class DisenoPuertosModule {}
