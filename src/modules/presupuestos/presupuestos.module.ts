import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { PdfModule } from '../../workers/pdf/pdf.module.js';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { DocumentoService } from './envio/documento.service.js';
import { Enlaces } from './envio/enlace.js';
import { EnvioController } from './envio/envio.controller.js';
import { EnvioService } from './envio/envio.service.js';
import {
  ProgramadorConstancia,
  ProgramadorPdf,
  TrabajosPresupuesto,
} from './envio/trabajos.processor.js';
import { COLA_PRESUPUESTOS } from './eventos.js';
import {
  PRESUPUESTO_ACEPTADO,
  PRESUPUESTOS_DE_CLIENTE,
} from '../../common/puertos.js';
import { PresupuestoAceptadoReal } from './aceptado.port.js';
import { VigenciaController } from './jobs/vigencia.controller.js';
import { VigenciaService } from './jobs/vigencia.service.js';
import { RelevamientosModule } from '../relevamientos/relevamientos.module.js';
import { PlanController } from './plan/plan.controller.js';
import { PlanService } from './plan/plan.service.js';
import { VistasService } from './vistas/vistas.service.js';
import { ClausulasPresupuestoController } from './clausulas.controller.js';
import { ClausulasPresupuestoService } from './clausulas.service.js';
import { VersionesController } from './versiones/versiones.controller.js';
import { VersionesService } from './versiones/versiones.service.js';
import { ContenidoService } from './contenido.service.js';
import { EventosPresupuestoSinConsumidor } from './eventos-sin-consumidor.js';
import { PresupuestosController } from './presupuestos.controller.js';
import { PresupuestosService } from './presupuestos.service.js';

/**
 * Spec 003, RF-5 a RF-19. Provee PresupuestosDeClientePort a la ficha del
 * cliente (002/CA-2.1) y PresupuestoAceptadoPort al registro desde el link
 * (001/RF-2), en lugar de las implementaciones vacías.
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
    VigenciaController,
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
    ProgramadorConstancia,
    VigenciaService,
    EventosPresupuestoSinConsumidor,
    { provide: PRESUPUESTO_ACEPTADO, useClass: PresupuestoAceptadoReal },
    { provide: PRESUPUESTOS_DE_CLIENTE, useExisting: PresupuestosService },
  ],
  exports: [
    PresupuestosService,
    EnvioService,
    DocumentoService,
    Enlaces,
    VigenciaService,
    PRESUPUESTOS_DE_CLIENTE,
    PRESUPUESTO_ACEPTADO,
  ],
})
export class PresupuestosModule {}
