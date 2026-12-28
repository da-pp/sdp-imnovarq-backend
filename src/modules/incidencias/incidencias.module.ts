import { Module } from '@nestjs/common';
import { IncidenciasPuertosModule } from './puertos/incidencias-puertos.module.js';

/**
 * Spec 015 (plan §4): incidencias y reclamos de obra con foto, responsable,
 * máquina de estados, bloqueo de la tarea por el puerto BLOQUEO_TAREAS de
 * tareas (en la misma transacción) y adicional por ADICIONAL_INCIDENCIA de
 * presupuestos. Los controladores (`IncidenciasObraController`,
 * `IncidenciasController` y `ReclamosClienteController`, nombres únicos por
 * N-056), servicios, registros tus y el consumidor `incidencias-avisos` llegan
 * con T007 a T009.
 */
@Module({
  imports: [IncidenciasPuertosModule],
})
export class IncidenciasModule {}
