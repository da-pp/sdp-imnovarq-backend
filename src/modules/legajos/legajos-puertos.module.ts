import { type ClassProvider, Module } from '@nestjs/common';
import { HABILITACION_CONTRATISTA } from '../tareas/puertos/puertos.js';
import { HabilitacionContratistaReal } from './puertos/implementaciones.js';

// T019: el puerto que la 010 cumple para la 007 y la 006 se provee desde acá.
// LEGAJOS (001) lo da InfraestructuraModule con `LegajosReal`, como
// TAREAS_ABIERTAS, porque UsuariosModule no importa módulos de dominio.
const PROVIDERS: ClassProvider[] = [
  { provide: HABILITACION_CONTRATISTA, useClass: HabilitacionContratistaReal },
];

/**
 * Implementaciones de los puertos que la 010 cumple para otras specs:
 * HABILITACION_CONTRATISTA (007, asignación; 006, Gantt). Solo depende de
 * Prisma (global) y del reloj, así TareasModule y CronogramaModule lo importan
 * sin ciclos (patrón de MaterialesPuertosModule).
 */
@Module({ providers: PROVIDERS, exports: PROVIDERS.map((p) => p.provide) })
export class LegajosPuertosModule {}
