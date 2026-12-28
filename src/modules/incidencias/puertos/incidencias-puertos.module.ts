import { Module } from '@nestjs/common';
import { INCIDENCIAS_OBRA } from '../../obras/puertos/puertos.js';
import { ParametrosIncidencias } from '../parametros.js';
import { IncidenciasObraReal } from './incidencias-obra.real.js';

const PROVIDERS = [
  ParametrosIncidencias,
  { provide: INCIDENCIAS_OBRA, useClass: IncidenciasObraReal },
];

/**
 * Lo que incidencias cumple para otros módulos (plan 015 §4): los parámetros
 * e INCIDENCIAS_OBRA para el tablero de obras. Solo depende de Prisma y la
 * configuración (globales), así ObrasModule lo importa sin ciclos (como
 * EncargosPuertosModule).
 */
@Module({
  providers: PROVIDERS,
  exports: [ParametrosIncidencias, INCIDENCIAS_OBRA],
})
export class IncidenciasPuertosModule {}
