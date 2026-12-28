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
import { ProveedoresPuertosModule } from '../proveedores/puertos/proveedores-puertos.module.js';
import { EncargosPuertosModule } from '../encargos/puertos/encargos-puertos.module.js';
import { RegistroArchivosPresupuestos } from './archivos/registro.js';
import { PlanosPartidaService } from './partidas/planos.service.js';
import { ADICIONAL_INCIDENCIA } from '../incidencias/puertos/puertos.js';
import { AdicionalIncidenciaReal } from './puertos/adicional-incidencia.real.js';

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
    // Spec 014: el proveedor del encargo y el tamaño de los planos de partida.
    ProveedoresPuertosModule,
    EncargosPuertosModule,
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
    PlanosPartidaService,
    RegistroArchivosPresupuestos,
    { provide: PRESUPUESTO_ACEPTADO, useClass: PresupuestoAceptadoReal },
    { provide: PRESUPUESTOS_DE_CLIENTE, useExisting: PresupuestosService },
    // Spec 015 (CA-5.1): el adicional desde un problema técnico.
    { provide: ADICIONAL_INCIDENCIA, useClass: AdicionalIncidenciaReal },
  ],
  exports: [
    PresupuestosService,
    PlanosPartidaService,
    EnvioService,
    DocumentoService,
    Enlaces,
    VigenciaService,
    PRESUPUESTOS_DE_CLIENTE,
    PRESUPUESTO_ACEPTADO,
    ADICIONAL_INCIDENCIA,
  ],
})
export class PresupuestosModule {}
