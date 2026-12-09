import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { AccesoObras } from './acceso.js';
import { FichaController } from './ficha/ficha.controller.js';
import { FichaService } from './ficha/ficha.service.js';
import { CambiosDeEstado } from './cambios.js';
import { EquipoController } from './equipo/equipo.controller.js';
import { EquipoService } from './equipo/equipo.service.js';
import { CreacionObras } from './creacion/creacion.service.js';
import { ParametrosObras } from './parametros.js';
import { PUERTOS_OBRAS } from './puertos/puertos.js';

/** Spec 005: obras, ficha técnica, checklist del cliente y su ciclo de vida. */
@Module({
  imports: [ArchivosModule],
  controllers: [FichaController, EquipoController],
  providers: [
    AccesoObras,
    FichaService,
    EquipoService,
    CambiosDeEstado,
    ParametrosObras,
    CreacionObras,
    ...PUERTOS_OBRAS,
  ],
  exports: [CambiosDeEstado],
})
export class ObrasModule {}
