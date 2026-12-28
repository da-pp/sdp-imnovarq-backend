import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { ObrasModule } from '../obras/obras.module.js';
import { TareasPuertosModule } from '../tareas/tareas-puertos.module.js';
import { AccesoIncidencias } from './acceso.js';
import { RegistroArchivosIncidencias } from './archivos/registro.js';
import { AvisosIncidencias } from './avisos/avisos.service.js';
import { IncidenciasObraController } from './incidencias/incidencias-obra.controller.js';
import { IncidenciasController } from './incidencias/incidencias.controller.js';
import { IncidenciasService } from './incidencias/incidencias.service.js';
import { IncidenciasPuertosModule } from './puertos/incidencias-puertos.module.js';
import { ReclamosClienteController } from './reclamos/reclamos-cliente.controller.js';
import { ReclamosService } from './reclamos/reclamos.service.js';

/**
 * Spec 015 (plan §4): incidencias y reclamos de obra con foto, responsable,
 * máquina de estados, bloqueo de la tarea por el puerto BLOQUEO_TAREAS de
 * tareas (en la misma transacción) y adicional por ADICIONAL_INCIDENCIA de
 * presupuestos. El estudio y el contratista entran por `incidencias-internas`
 * y el cliente por `reclamos-cliente` (H1). Nombres de controladores únicos
 * (N-056).
 */
@Module({
  imports: [
    IncidenciasPuertosModule,
    TareasPuertosModule,
    ObrasModule,
    ArchivosModule,
  ],
  controllers: [
    IncidenciasObraController,
    IncidenciasController,
    ReclamosClienteController,
  ],
  providers: [
    AccesoIncidencias,
    IncidenciasService,
    ReclamosService,
    RegistroArchivosIncidencias,
    AvisosIncidencias,
  ],
})
export class IncidenciasModule {}
