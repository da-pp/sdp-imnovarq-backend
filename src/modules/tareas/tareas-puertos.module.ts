import { Module } from '@nestjs/common';

const PROVIDERS: {
  provide: string;
  useClass: new (...a: never[]) => unknown;
}[] = [];

/**
 * Implementaciones reales de los puertos que la 007 cumple para otras specs
 * (T027): EJECUCION_TAREAS (006), TAREAS_ASIGNADAS y COMPROMETIDO (005),
 * AVANCE_CERTIFICADO (004), TAREAS_ABIERTAS (001). Solo depende de Prisma y la
 * configuración (globales), así los demás módulos lo importan sin ciclos.
 */
@Module({ providers: PROVIDERS, exports: PROVIDERS.map((p) => p.provide) })
export class TareasPuertosModule {}
