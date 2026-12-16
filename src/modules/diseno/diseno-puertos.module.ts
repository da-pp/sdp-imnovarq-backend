import { Module } from '@nestjs/common';

/**
 * Implementaciones reales de los puertos que la 008 cumple para otras specs:
 * DISENO_CERRADO (005), desde T017. Solo depende de Prisma (global), así
 * ObrasModule lo importa sin ciclos (como TareasPuertosModule).
 */
@Module({})
export class DisenoPuertosModule {}
