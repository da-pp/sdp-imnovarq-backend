import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { AccesoLegajos } from './acceso.js';
import { RegistroArchivosLegajos } from './archivos/registro.js';
import { AvisosLegajos } from './avisos/avisos.service.js';
import { AyudantesController } from './ayudantes/ayudantes.controller.js';
import { AyudantesService } from './ayudantes/ayudantes.service.js';
import { CambiosCbuController } from './cbu/cambios-cbu.controller.js';
import { CambiosCbuService } from './cbu/cambios-cbu.service.js';
import { CredencialesController } from './credenciales/credenciales.controller.js';
import { CredencialesService } from './credenciales/credenciales.service.js';
import { MiCredencialController } from './credenciales/mi-credencial.controller.js';
import { PublicoCredencialesController } from './credenciales/publico.controller.js';
import { LegajosPuertosModule } from './legajos-puertos.module.js';
import { LegajosController } from './legajos/legajos.controller.js';
import { LegajosService } from './legajos/legajos.service.js';
import { MiLegajoController } from './mi-legajo/mi-legajo.controller.js';
import { MiLegajoService } from './mi-legajo/mi-legajo.service.js';
import { ParametrosLegajos } from './parametros.js';
import {
  BarridoLegajos,
  COLA_LEGAJOS,
  TrabajosLegajos,
} from './vencimientos/barrido.js';

/**
 * Spec 010, grupos A y B (plan §4): legajos, documentación, ayudantes, cambios
 * de CBU, vencimientos y credenciales QR con su página pública.
 */
@Module({
  imports: [
    LegajosPuertosModule,
    ArchivosModule,
    BullModule.registerQueue({ name: COLA_LEGAJOS }),
  ],
  controllers: [
    MiLegajoController,
    CambiosCbuController,
    LegajosController,
    AyudantesController,
    MiCredencialController,
    CredencialesController,
    PublicoCredencialesController,
  ],
  providers: [
    ParametrosLegajos,
    AccesoLegajos,
    RegistroArchivosLegajos,
    LegajosService,
    AyudantesService,
    MiLegajoService,
    CambiosCbuService,
    CredencialesService,
    AvisosLegajos,
    BarridoLegajos,
    TrabajosLegajos,
  ],
  exports: [ParametrosLegajos],
})
export class LegajosModule {}
