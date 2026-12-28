import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { CronogramaModule } from '../cronograma/cronograma.module.js';
import { ObrasModule } from '../obras/obras.module.js';
import { AsignacionController } from './asignacion/asignacion.controller.js';
import { AsignacionTareas } from './asignacion/asignacion.service.js';
import { AvisosTareas } from './avisos/avisos.service.js';
import { CancelacionTareas } from './cancelacion.js';
import { BarridoTareas, TrabajosTareas } from './avisos/trabajos.js';
import { COLA_TAREAS } from './eventos.js';
import { ConsultasTareas } from './consultas/consultas.service.js';
import { EjecucionController } from './ejecucion/ejecucion.controller.js';
import { EjecucionTareas } from './ejecucion/ejecucion.service.js';
import { EvidenciasController } from './evidencias/evidencias.controller.js';
import { EvidenciasTarea } from './evidencias/evidencias.service.js';
import { RegistroFotosTarea } from './evidencias/registro.js';
import { GaleriaController } from './galeria/galeria.controller.js';
import { GaleriaObra } from './galeria/galeria.service.js';
import { ListaTareas, ListaTareasController } from './consultas/lista.js';
import { PagosController } from './pagos/pagos.controller.js';
import { PagosTareas } from './pagos/pagos.service.js';
import { RevisionController } from './revision/revision.controller.js';
import { RevisionTareas } from './revision/revision.service.js';
import { AccesoTareas } from './acceso.js';
import { ParametrosTareas } from './parametros.js';
import { PlanosController } from './planos/planos.controller.js';
import { PlanosTarea } from './planos/planos.service.js';
import { PUERTOS_TAREAS } from './puertos/puertos.js';
import { TareasPuertosModule } from './tareas-puertos.module.js';
import { MaterialesPuertosModule } from '../materiales/materiales-puertos.module.js';
import { LegajosPuertosModule } from '../legajos/legajos-puertos.module.js';

/** Spec 007: ciclo de ejecución de las tareas (plan §4). */
@Module({
  imports: [
    TareasPuertosModule,
    MaterialesPuertosModule,
    LegajosPuertosModule,
    ArchivosModule,
    ObrasModule,
    CronogramaModule,
    BullModule.registerQueue({ name: COLA_TAREAS }),
  ],
  // PagosController antes: tareas/a-pagar es más específica que tareas/:id.
  controllers: [
    ListaTareasController,
    PagosController,
    PlanosController,
    AsignacionController,
    EjecucionController,
    EvidenciasController,
    RevisionController,
    GaleriaController,
  ],
  providers: [
    ParametrosTareas,
    AccesoTareas,
    PlanosTarea,
    AsignacionTareas,
    AvisosTareas,
    CancelacionTareas,
    BarridoTareas,
    TrabajosTareas,
    EjecucionTareas,
    ConsultasTareas,
    ListaTareas,
    RegistroFotosTarea,
    EvidenciasTarea,
    RevisionTareas,
    GaleriaObra,
    PagosTareas,
    ...PUERTOS_TAREAS,
  ],
  exports: [ParametrosTareas, PagosTareas],
})
export class TareasModule {}
