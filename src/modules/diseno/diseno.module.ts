import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { ObrasModule } from '../obras/obras.module.js';
import { AccesoDiseno } from './acceso.js';
import { AprobacionController } from './aprobacion/aprobacion.controller.js';
import { AprobacionDiseno } from './aprobacion/aprobacion.service.js';
import { ArchivosDisenoController } from './archivos/archivos.controller.js';
import { DescargasDiseno } from './archivos/descargas.js';
import { RegistroArchivosDiseno } from './archivos/registro.js';
import {
  AvisosDiseno,
  ChatDiseno,
  DocumentosDiseno,
} from './avisos/avisos.service.js';
import { BarridoDiseno, TrabajosDiseno } from './avisos/barrido.js';
import { DisenoPuertosModule } from './diseno-puertos.module.js';
import { COLA_DISENO } from './eventos.js';
import { ObservacionesController } from './observaciones/observaciones.controller.js';
import { ObservacionesDiseno } from './observaciones/observaciones.service.js';
import { ParametrosDiseno } from './parametros.js';
import { CHAT_DISENO, ChatDisenoNulo } from './puertos/puertos.js';
import {
  DisenoObraController,
  VersionesController,
} from './versiones/versiones.controller.js';
import { VersionesDiseno } from './versiones/versiones.service.js';

/** Spec 008: diseño colaborativo (plan §4). */
@Module({
  imports: [
    DisenoPuertosModule,
    ArchivosModule,
    ObrasModule,
    BullModule.registerQueue({ name: COLA_DISENO }),
  ],
  controllers: [
    DisenoObraController,
    VersionesController,
    ArchivosDisenoController,
    ObservacionesController,
    AprobacionController,
  ],
  providers: [
    ParametrosDiseno,
    AccesoDiseno,
    VersionesDiseno,
    RegistroArchivosDiseno,
    DescargasDiseno,
    ObservacionesDiseno,
    AprobacionDiseno,
    AvisosDiseno,
    DocumentosDiseno,
    ChatDiseno,
    BarridoDiseno,
    TrabajosDiseno,
    { provide: CHAT_DISENO, useClass: ChatDisenoNulo },
  ],
  exports: [BarridoDiseno],
})
export class DisenoModule {}
