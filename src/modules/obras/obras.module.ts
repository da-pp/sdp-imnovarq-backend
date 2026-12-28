import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { AccesoObras } from './acceso.js';
import { FichaController } from './ficha/ficha.controller.js';
import { FichaService } from './ficha/ficha.service.js';
import { ChecklistController } from './checklist/checklist.controller.js';
import {
  CHECKLIST_COMPLETO,
  ChecklistCompleto,
  ChecklistService,
  RecordatoriosChecklist,
  TrabajosObras,
} from './checklist/checklist.service.js';
import { COLA_OBRAS } from './eventos.js';
import { AvisosObra } from './avisos.js';
import {
  CancelacionController,
  DevolucionesController,
} from './cancelacion/cancelacion.controller.js';
import { CancelacionObras } from './cancelacion/cancelacion.service.js';
import { LiquidacionObras } from './cancelacion/liquidacion.service.js';
import { PdfModule } from '../../workers/pdf/pdf.module.js';
import { ConsultasController } from './consultas/consultas.controller.js';
import { ConsultasObras } from './consultas/consultas.service.js';
import { EstadoController } from './estado/estado.controller.js';
import { EstadoObras } from './estado/estado.service.js';
import { InicioController } from './inicio/inicio.controller.js';
import { InicioObras } from './inicio/inicio.service.js';
import { CambiosDeEstado } from './cambios.js';
import { EquipoController } from './equipo/equipo.controller.js';
import { EquipoService } from './equipo/equipo.service.js';
import { CreacionObras } from './creacion/creacion.service.js';
import { ParametrosObras } from './parametros.js';
import { DOCUMENTOS, PUERTOS_OBRAS } from './puertos/puertos.js';
import { CronogramaPuertosModule } from '../cronograma/cronograma-puertos.module.js';
import { TareasPuertosModule } from '../tareas/tareas-puertos.module.js';
import { DisenoPuertosModule } from '../diseno/diseno-puertos.module.js';
import { GastosClientePuertosModule } from '../gastos-cliente/gastos-cliente-puertos.module.js';
import { IncidenciasPuertosModule } from '../incidencias/puertos/incidencias-puertos.module.js';

/** Spec 005: obras, ficha técnica, checklist del cliente y su ciclo de vida. */
@Module({
  imports: [
    CronogramaPuertosModule,
    TareasPuertosModule,
    DisenoPuertosModule,
    GastosClientePuertosModule,
    IncidenciasPuertosModule,
    ArchivosModule,
    PdfModule,
    BullModule.registerQueue({ name: COLA_OBRAS }),
  ],
  controllers: [
    FichaController,
    EquipoController,
    ChecklistController,
    InicioController,
    EstadoController,
    CancelacionController,
    DevolucionesController,
    ConsultasController,
  ],
  providers: [
    AccesoObras,
    FichaService,
    EquipoService,
    ChecklistService,
    AvisosObra,
    InicioObras,
    EstadoObras,
    CancelacionObras,
    LiquidacionObras,
    ConsultasObras,
    RecordatoriosChecklist,
    TrabajosObras,
    { provide: CHECKLIST_COMPLETO, useClass: ChecklistCompleto },
    CambiosDeEstado,
    ParametrosObras,
    CreacionObras,
    ...PUERTOS_OBRAS,
  ],
  exports: [CambiosDeEstado, CHECKLIST_COMPLETO, AccesoObras, DOCUMENTOS],
})
export class ObrasModule {}
