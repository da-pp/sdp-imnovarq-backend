import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { CronogramaModule } from '../cronograma/cronograma.module.js';
import { ObrasModule } from '../obras/obras.module.js';
import { AsignacionController } from './asignacion/asignacion.controller.js';
import { AsignacionTareas } from './asignacion/asignacion.service.js';
import { AvisosTareas } from './avisos/avisos.service.js';
import { ConsultasTareas } from './consultas/consultas.service.js';
import { EjecucionController } from './ejecucion/ejecucion.controller.js';
import { EjecucionTareas } from './ejecucion/ejecucion.service.js';
import { EvidenciasController } from './evidencias/evidencias.controller.js';
import { EvidenciasTarea } from './evidencias/evidencias.service.js';
import { RegistroFotosTarea } from './evidencias/registro.js';
import { RevisionController } from './revision/revision.controller.js';
import { RevisionTareas } from './revision/revision.service.js';
import { AccesoTareas } from './acceso.js';
import { ParametrosTareas } from './parametros.js';
import { PlanosController } from './planos/planos.controller.js';
import { PlanosTarea } from './planos/planos.service.js';
import { PUERTOS_TAREAS } from './puertos/puertos.js';
import { TareasPuertosModule } from './tareas-puertos.module.js';

/** Spec 007: ciclo de ejecución de las tareas (plan §4). */
@Module({
  imports: [TareasPuertosModule, ArchivosModule, ObrasModule, CronogramaModule],
  controllers: [
    PlanosController,
    AsignacionController,
    EjecucionController,
    EvidenciasController,
    RevisionController,
  ],
  providers: [
    ParametrosTareas,
    AccesoTareas,
    PlanosTarea,
    AsignacionTareas,
    AvisosTareas,
    EjecucionTareas,
    ConsultasTareas,
    RegistroFotosTarea,
    EvidenciasTarea,
    RevisionTareas,
    ...PUERTOS_TAREAS,
  ],
  exports: [ParametrosTareas],
})
export class TareasModule {}
