import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { AccesoLegajos } from './acceso.js';
import { RegistroArchivosLegajos } from './archivos/registro.js';
import { LegajosPuertosModule } from './legajos-puertos.module.js';
import { LegajosController } from './legajos/legajos.controller.js';
import { LegajosService } from './legajos/legajos.service.js';
import { ParametrosLegajos } from './parametros.js';

/**
 * Spec 010, grupos A y B (plan §4): legajos, documentación, ayudantes, cambios
 * de CBU, vencimientos y credenciales QR con su página pública.
 */
@Module({
  imports: [LegajosPuertosModule, ArchivosModule],
  controllers: [LegajosController],
  providers: [
    ParametrosLegajos,
    AccesoLegajos,
    RegistroArchivosLegajos,
    LegajosService,
  ],
  exports: [ParametrosLegajos],
})
export class LegajosModule {}
