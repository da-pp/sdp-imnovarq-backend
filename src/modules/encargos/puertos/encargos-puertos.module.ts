import { Module } from '@nestjs/common';
import { ParametrosEncargos } from '../parametros.js';

const PROVIDERS = [ParametrosEncargos];

/**
 * Lo que encargos cumple para otros módulos (plan 014 §4, §6.6): los
 * parámetros (el registro `partida-plano` de presupuestos usa el mismo tamaño
 * máximo) y, con T010, `EntregasEncargoReal` como ENTREGAS_ENCARGO
 * (`useExisting`). Solo depende de Prisma y la configuración (globales), así
 * CronogramaModule lo importa sin ciclos (como MaterialesPuertosModule).
 */
@Module({ providers: PROVIDERS, exports: PROVIDERS })
export class EncargosPuertosModule {}
