import { Module } from '@nestjs/common';

/**
 * Implementaciones reales de los puertos que la 006 cumple para otras specs
 * (CRONOGRAMA_ARMADO y TAREAS_ASIGNADAS de la 005, HITOS de la 004). Solo
 * depende de Prisma (global), así Obras y Cobros lo importan sin ciclos.
 * Se completan en T022 y T026.
 */
@Module({ providers: [], exports: [] })
export class CronogramaPuertosModule {}
