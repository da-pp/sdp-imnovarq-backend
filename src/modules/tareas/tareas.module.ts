import { Module } from '@nestjs/common';
import { ParametrosTareas } from './parametros.js';
import { PUERTOS_TAREAS } from './puertos/puertos.js';
import { TareasPuertosModule } from './tareas-puertos.module.js';

/** Spec 007: ciclo de ejecución de las tareas (plan §4). */
@Module({
  imports: [TareasPuertosModule],
  providers: [ParametrosTareas, ...PUERTOS_TAREAS],
  exports: [ParametrosTareas],
})
export class TareasModule {}
