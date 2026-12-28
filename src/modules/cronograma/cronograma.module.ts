import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ObrasModule } from '../obras/obras.module.js';
import { TareasPuertosModule } from '../tareas/tareas-puertos.module.js';
import { MaterialesPuertosModule } from '../materiales/materiales-puertos.module.js';
import { LegajosPuertosModule } from '../legajos/legajos-puertos.module.js';
import { EncargosPuertosModule } from '../encargos/puertos/encargos-puertos.module.js';
import { COLA_CRONOGRAMA } from './eventos.js';
import { ParametrosCronograma } from './parametros.js';
import { CambiosCronograma } from './cambios/cambios.service.js';
import {
  AlertasCronograma,
  TrabajosCronograma,
} from './alertas/alertas.service.js';
import { RecalculosExternos } from './cambios/recalculos.js';
import { LectorCronograma } from './cambios/estado.js';
import { CronogramaController } from './cronograma.controller.js';
import { CronogramaService } from './cronograma.service.js';
import { VistasPorPerfilController } from './vistas/perfiles.controller.js';
import { VistasPorPerfil } from './vistas/perfiles.service.js';
import { VistaGantt } from './vistas/gantt.js';
import { GeneracionCronograma } from './generacion/generacion.service.js';
import { FeriadosController } from './feriados/feriados.controller.js';
import { FeriadosService } from './feriados/feriados.service.js';
import { HitosController } from './hitos/hitos.controller.js';
import { HitosService } from './hitos/hitos.service.js';
import { LineaBaseController } from './linea-base/linea-base.controller.js';
import { LineaBaseService } from './linea-base/linea-base.service.js';
import {
  DISPONIBILIDAD_CONTRATISTA,
  PUERTOS_CRONOGRAMA,
} from './puertos/puertos.js';

/** Spec 006: cronograma, Gantt, líneas base, hitos, feriados y alertas. */
@Module({
  imports: [
    ObrasModule,
    TareasPuertosModule,
    MaterialesPuertosModule,
    LegajosPuertosModule,
    // Spec 014: ENTREGAS_ENCARGO (restricción de la instalación, hitos y semana).
    EncargosPuertosModule,
    BullModule.registerQueue({ name: COLA_CRONOGRAMA }),
  ],
  controllers: [
    CronogramaController,
    LineaBaseController,
    FeriadosController,
    HitosController,
    VistasPorPerfilController,
  ],
  providers: [
    ParametrosCronograma,
    LectorCronograma,
    CambiosCronograma,
    VistaGantt,
    CronogramaService,
    GeneracionCronograma,
    LineaBaseService,
    FeriadosService,
    RecalculosExternos,
    HitosService,
    VistasPorPerfil,
    AlertasCronograma,
    TrabajosCronograma,
    ...PUERTOS_CRONOGRAMA,
  ],
  // Spec 007: tareas recalcula y detecta conflictos con el mismo lector y motor.
  exports: [
    CambiosCronograma,
    LectorCronograma,
    RecalculosExternos,
    DISPONIBILIDAD_CONTRATISTA,
  ],
})
export class CronogramaModule {}
