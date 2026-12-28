import { Module } from '@nestjs/common';
import {
  ENTREGAS_TAREA,
  EntregasTareaNulo,
} from '../cronograma/puertos/puertos.js';
import { MATERIALES_TAREA } from '../tareas/puertos/puertos.js';
import { MaterialesTareaReal } from './puertos/implementaciones.js';

// T003: los puertos que la 009 cumple para la 007 y la 006 se proveen desde acá.
// ENTREGAS_TAREA sigue con la nula hasta T016.
const PROVIDERS = [
  { provide: MATERIALES_TAREA, useClass: MaterialesTareaReal },
  { provide: ENTREGAS_TAREA, useClass: EntregasTareaNulo },
];

/**
 * Implementaciones de los puertos que la 009 cumple para otras specs:
 * MATERIALES_TAREA (007, guarda del inicio) y ENTREGAS_TAREA (006, motor y
 * semana). Solo depende de Prisma (global), así TareasModule y
 * CronogramaModule lo importan sin ciclos (como TareasPuertosModule).
 */
@Module({ providers: PROVIDERS, exports: PROVIDERS.map((p) => p.provide) })
export class MaterialesPuertosModule {}
