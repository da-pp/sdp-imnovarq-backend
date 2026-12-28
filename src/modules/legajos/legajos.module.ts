import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { AccesoLegajos } from './acceso.js';
import { RegistroArchivosLegajos } from './archivos/registro.js';
import { AvisosCbuSinConsumidor } from './avisos/sin-consumidor.js';
import { AyudantesController } from './ayudantes/ayudantes.controller.js';
import { AyudantesService } from './ayudantes/ayudantes.service.js';
import { CambiosCbuController } from './cbu/cambios-cbu.controller.js';
import { CambiosCbuService } from './cbu/cambios-cbu.service.js';
import { LegajosPuertosModule } from './legajos-puertos.module.js';
import { LegajosController } from './legajos/legajos.controller.js';
import { LegajosService } from './legajos/legajos.service.js';
import { MiLegajoController } from './mi-legajo/mi-legajo.controller.js';
import { MiLegajoService } from './mi-legajo/mi-legajo.service.js';
import { ParametrosLegajos } from './parametros.js';

/**
 * Spec 010, grupos A y B (plan §4): legajos, documentación, ayudantes, cambios
 * de CBU, vencimientos y credenciales QR con su página pública.
 */
@Module({
  imports: [LegajosPuertosModule, ArchivosModule],
  controllers: [
    MiLegajoController,
    CambiosCbuController,
    LegajosController,
    AyudantesController,
  ],
  providers: [
    ParametrosLegajos,
    AccesoLegajos,
    RegistroArchivosLegajos,
    LegajosService,
    AyudantesService,
    MiLegajoService,
    CambiosCbuService,
    AvisosCbuSinConsumidor,
  ],
  exports: [ParametrosLegajos],
})
export class LegajosModule {}
