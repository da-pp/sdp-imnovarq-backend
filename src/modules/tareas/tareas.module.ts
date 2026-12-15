import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { AccesoTareas } from './acceso.js';
import { ParametrosTareas } from './parametros.js';
import { PlanosController } from './planos/planos.controller.js';
import { PlanosTarea } from './planos/planos.service.js';
import { PUERTOS_TAREAS } from './puertos/puertos.js';
import { TareasPuertosModule } from './tareas-puertos.module.js';

/** Spec 007: ciclo de ejecución de las tareas (plan §4). */
@Module({
  imports: [TareasPuertosModule, ArchivosModule],
  controllers: [PlanosController],
  providers: [ParametrosTareas, AccesoTareas, PlanosTarea, ...PUERTOS_TAREAS],
  exports: [ParametrosTareas],
})
export class TareasModule {}
