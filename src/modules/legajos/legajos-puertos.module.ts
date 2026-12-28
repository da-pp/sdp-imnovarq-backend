import { type ClassProvider, Module } from '@nestjs/common';

// T019 suma acá HabilitacionContratistaReal (HABILITACION_CONTRATISTA) y lo exporta.
const PROVIDERS: ClassProvider[] = [];

/**
 * Implementaciones de los puertos que la 010 cumple para otras specs:
 * HABILITACION_CONTRATISTA (007, asignación; 006, Gantt). Solo depende de
 * Prisma (global) y del reloj, así TareasModule y CronogramaModule lo importan
 * sin ciclos (patrón de MaterialesPuertosModule).
 */
@Module({ providers: PROVIDERS, exports: PROVIDERS.map((p) => p.provide) })
export class LegajosPuertosModule {}
