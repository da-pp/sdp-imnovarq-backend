import { Module } from '@nestjs/common';
import { AVANCE_CERTIFICADO } from '../cobros/puertos/puertos.js';
import { EJECUCION_TAREAS } from '../cronograma/puertos/puertos.js';
import { COMPROMETIDO } from '../obras/puertos/puertos.js';
import {
  AvanceCertificadoReal,
  ComprometidoReal,
  EjecucionTareasReal,
} from './puertos/implementaciones.js';

const PROVIDERS = [
  { provide: EJECUCION_TAREAS, useClass: EjecucionTareasReal },
  { provide: AVANCE_CERTIFICADO, useClass: AvanceCertificadoReal },
  { provide: COMPROMETIDO, useClass: ComprometidoReal },
];

/**
 * Implementaciones reales de los puertos que la 007 cumple para otras specs
 * (T027): EJECUCION_TAREAS (006), COMPROMETIDO (005) y AVANCE_CERTIFICADO
 * (004). TAREAS_ASIGNADAS sigue en CronogramaPuertosModule y TAREAS_ABIERTAS
 * (001) en la infraestructura, con las implementaciones de la 007. Solo
 * depende de Prisma (global), así los demás módulos lo importan sin ciclos.
 */
@Module({ providers: PROVIDERS, exports: PROVIDERS.map((p) => p.provide) })
export class TareasPuertosModule {}
