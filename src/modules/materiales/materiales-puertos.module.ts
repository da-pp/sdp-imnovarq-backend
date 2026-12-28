import { Module } from '@nestjs/common';
import {
  ENTREGAS_TAREA,
  EntregasTareaNulo,
} from '../cronograma/puertos/puertos.js';
import {
  MATERIALES_TAREA,
  MaterialesTareaNulo,
} from '../tareas/puertos/puertos.js';

// T003: los puertos que la 009 cumple para la 007 y la 006 se proveen desde acá.
// Arrancan con las nulas; T012 y T016 ponen las reales.
const PROVIDERS = [
  { provide: MATERIALES_TAREA, useClass: MaterialesTareaNulo },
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
