import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ObrasModule } from '../obras/obras.module.js';
import { COLA_CRONOGRAMA } from './eventos.js';
import { ParametrosCronograma } from './parametros.js';
import { PUERTOS_CRONOGRAMA } from './puertos/puertos.js';

/** Spec 006: cronograma, Gantt, líneas base, hitos, feriados y alertas. */
@Module({
  imports: [ObrasModule, BullModule.registerQueue({ name: COLA_CRONOGRAMA })],
  controllers: [],
  providers: [ParametrosCronograma, ...PUERTOS_CRONOGRAMA],
})
export class CronogramaModule {}
