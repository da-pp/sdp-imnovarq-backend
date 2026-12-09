import { Module } from '@nestjs/common';
import {
  CRONOGRAMA_ARMADO,
  TAREAS_ASIGNADAS,
} from '../obras/puertos/puertos.js';
import { HITOS } from '../cobros/puertos/puertos.js';
import {
  CronogramaArmadoReal,
  HitosReales,
  TareasAsignadasCompuesto,
} from './puertos/implementaciones.js';

const PROVIDERS = [
  { provide: CRONOGRAMA_ARMADO, useClass: CronogramaArmadoReal },
  { provide: TAREAS_ASIGNADAS, useClass: TareasAsignadasCompuesto },
  { provide: HITOS, useClass: HitosReales },
];

/**
 * Implementaciones reales de los puertos que la 006 cumple para otras specs
 * (CRONOGRAMA_ARMADO y TAREAS_ASIGNADAS de la 005, HITOS de la 004). Solo
 * depende de Prisma y la configuración (globales), así Obras y Cobros lo
 * importan sin ciclos.
 */
@Module({ providers: PROVIDERS, exports: PROVIDERS.map((p) => p.provide) })
export class CronogramaPuertosModule {}
