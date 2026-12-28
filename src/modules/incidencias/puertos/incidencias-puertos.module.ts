import { Module } from '@nestjs/common';
import { ParametrosIncidencias } from '../parametros.js';

const PROVIDERS = [ParametrosIncidencias];

/**
 * Lo que incidencias cumple para otros módulos (plan 015 §4): los parámetros
 * y, con T007, `IncidenciasObraReal` como INCIDENCIAS_OBRA para el tablero de
 * obras (`useExisting`). Solo depende de Prisma y la configuración (globales),
 * así ObrasModule lo importa sin ciclos (como EncargosPuertosModule).
 */
@Module({ providers: PROVIDERS, exports: PROVIDERS })
export class IncidenciasPuertosModule {}
