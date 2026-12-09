import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AgendaController } from './agenda.controller.js';
import { CitasService } from './citas.service.js';
import { COLA_RECORDATORIOS } from './eventos.js';
import {
  RecordatoriosProcesador,
  RecordatoriosProgramador,
} from './recordatorio.processor.js';

/** Spec 002, RF-4: citas, agenda y recordatorios. Google Calendar en su módulo. */
@Module({
  imports: [BullModule.registerQueue({ name: COLA_RECORDATORIOS })],
  controllers: [AgendaController],
  providers: [CitasService, RecordatoriosProcesador, RecordatoriosProgramador],
  exports: [CitasService],
})
export class AgendaModule {}
