import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { PdfModule } from '../../workers/pdf/pdf.module.js';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { DocumentoService } from './envio/documento.service.js';
import { Enlaces } from './envio/enlace.js';
import { EnvioController } from './envio/envio.controller.js';
import { EnvioService } from './envio/envio.service.js';
import {
  ProgramadorPdf,
  TrabajosPresupuesto,
} from './envio/trabajos.processor.js';
import { COLA_PRESUPUESTOS } from './eventos.js';
import { PRESUPUESTOS_DE_CLIENTE } from '../../common/puertos.js';
import { RelevamientosModule } from '../relevamientos/relevamientos.module.js';
import { PlanController } from './plan/plan.controller.js';
import { PlanService } from './plan/plan.service.js';
import { VistasService } from './vistas/vistas.service.js';
import { ClausulasPresupuestoController } from './clausulas.controller.js';
import { ClausulasPresupuestoService } from './clausulas.service.js';
import { VersionesController } from './versiones/versiones.controller.js';
import { VersionesService } from './versiones/versiones.service.js';
import { ContenidoService } from './contenido.service.js';
import { PresupuestosController } from './presupuestos.controller.js';
import { PresupuestosService } from './presupuestos.service.js';

/**
 * Spec 003, RF-5 a RF-19. Provee PresupuestosDeClientePort a la ficha del
 * cliente (002/CA-2.1), en lugar de la implementación vacía.
 */
@Global()
@Module({
  imports: [
    RelevamientosModule,
    ArchivosModule,
    PdfModule,
    BullModule.registerQueue({ name: COLA_PRESUPUESTOS }),
  ],
  controllers: [
    PresupuestosController,
    PlanController,
    EnvioController,
    ClausulasPresupuestoController,
    VersionesController,
  ],
  providers: [
    PresupuestosService,
    ContenidoService,
    PlanService,
    VistasService,
    Enlaces,
    EnvioService,
    ClausulasPresupuestoService,
    VersionesService,
    DocumentoService,
    TrabajosPresupuesto,
    ProgramadorPdf,
    { provide: PRESUPUESTOS_DE_CLIENTE, useExisting: PresupuestosService },
  ],
  exports: [
    PresupuestosService,
    EnvioService,
    DocumentoService,
    Enlaces,
    PRESUPUESTOS_DE_CLIENTE,
  ],
})
export class PresupuestosModule {}
