import { Module } from '@nestjs/common';
import { AVANCE_CERTIFICADO } from '../cobros/puertos/puertos.js';
import { EJECUCION_TAREAS } from '../cronograma/puertos/puertos.js';
import { COMPROMETIDO } from '../obras/puertos/puertos.js';
import {
  AvanceCertificadoReal,
  ComprometidoReal,
  EjecucionTareasReal,
} from './puertos/implementaciones.js';
import { BloqueoTareasReal } from './puertos/bloqueo-tareas.real.js';
import { BLOQUEO_TAREAS } from './puertos/puertos.js';

const PROVIDERS = [
  { provide: EJECUCION_TAREAS, useClass: EjecucionTareasReal },
  { provide: AVANCE_CERTIFICADO, useClass: AvanceCertificadoReal },
  { provide: COMPROMETIDO, useClass: ComprometidoReal },
  { provide: BLOQUEO_TAREAS, useClass: BloqueoTareasReal },
];

/**
 * Implementaciones reales de los puertos que la 007 cumple para otras specs
 * (T027): EJECUCION_TAREAS (006), COMPROMETIDO (005) y AVANCE_CERTIFICADO
 * (004), y BLOQUEO_TAREAS (015, la incidencia bloquea y desbloquea la tarea en
 * su transacción). TAREAS_ASIGNADAS sigue en CronogramaPuertosModule y TAREAS_ABIERTAS
 * (001) en la infraestructura, con las implementaciones de la 007. Solo
 * depende de Prisma, el outbox, la auditoría y el reloj (globales), así los demás módulos lo importan sin ciclos.
 */
@Module({ providers: PROVIDERS, exports: PROVIDERS.map((p) => p.provide) })
export class TareasPuertosModule {}
