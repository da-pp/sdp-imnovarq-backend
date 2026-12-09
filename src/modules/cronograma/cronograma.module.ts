import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ObrasModule } from '../obras/obras.module.js';
import { COLA_CRONOGRAMA } from './eventos.js';
import { ParametrosCronograma } from './parametros.js';
import { CambiosCronograma } from './cambios/cambios.service.js';
import { LectorCronograma } from './cambios/estado.js';
import { CronogramaController } from './cronograma.controller.js';
import { CronogramaService } from './cronograma.service.js';
import { VistaGantt } from './vistas/gantt.js';
import { GeneracionCronograma } from './generacion/generacion.service.js';
import { PUERTOS_CRONOGRAMA } from './puertos/puertos.js';

/** Spec 006: cronograma, Gantt, líneas base, hitos, feriados y alertas. */
@Module({
  imports: [ObrasModule, BullModule.registerQueue({ name: COLA_CRONOGRAMA })],
  controllers: [CronogramaController],
  providers: [
    ParametrosCronograma,
    LectorCronograma,
    CambiosCronograma,
    VistaGantt,
    CronogramaService,
    GeneracionCronograma,
    ...PUERTOS_CRONOGRAMA,
  ],
  exports: [CambiosCronograma],
})
export class CronogramaModule {}
