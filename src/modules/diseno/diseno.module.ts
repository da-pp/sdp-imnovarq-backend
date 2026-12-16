import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { ObrasModule } from '../obras/obras.module.js';
import { DisenoPuertosModule } from './diseno-puertos.module.js';
import { COLA_DISENO } from './eventos.js';
import { ParametrosDiseno } from './parametros.js';
import { CHAT_DISENO, ChatDisenoNulo } from './puertos/puertos.js';

/** Spec 008: diseño colaborativo (plan §4). */
@Module({
  imports: [
    DisenoPuertosModule,
    ArchivosModule,
    ObrasModule,
    BullModule.registerQueue({ name: COLA_DISENO }),
  ],
  controllers: [],
  providers: [
    ParametrosDiseno,
    { provide: CHAT_DISENO, useClass: ChatDisenoNulo },
  ],
})
export class DisenoModule {}
