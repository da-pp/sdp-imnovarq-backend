import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { PdfModule } from '../../workers/pdf/pdf.module.js';
import { DisparadoresController } from './disparadores/disparadores.controller.js';
import { Disparadores } from './disparadores/disparadores.service.js';
import { AvanceCobros, AvanceController } from './avance/avance.service.js';
import { ParametrosCobros } from './avance/parametros.js';
import { COLA_COBROS } from './eventos.js';
import {
  EstadoDeCuentaController,
  EstadoDeCuentaService,
} from './estado-de-cuenta/estado-de-cuenta.js';
import { BarridoCobros } from './jobs/barrido.service.js';
import { MorososController, MorososService } from './jobs/morosos.js';
import { PlanEnCursoController } from './plan/plan-en-curso.controller.js';
import { PlanEnCursoService } from './plan/plan-en-curso.service.js';
import { RecibosController } from './recibos/recibos.controller.js';
import { RecibosService, TrabajosCobros } from './recibos/recibos.service.js';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { AccesoCobros } from './acceso.js';
import {
  ComprobantesController,
  RevisionComprobantesController,
} from './comprobantes/comprobantes.controller.js';
import { AvisosPago } from './pagos/avisos.service.js';
import { PagosController } from './pagos/pagos.controller.js';
import { PagosService } from './pagos/pagos.service.js';
import { RegistroPagos } from './pagos/registro.js';
import { Sena } from './sena/sena.js';
import { ComprobantesService } from './comprobantes/comprobantes.service.js';
import { CuotasService } from './cuotas/cuotas.service.js';
import { CronogramaPuertosModule } from '../cronograma/cronograma-puertos.module.js';
import {
  AVANCE_CERTIFICADO,
  AvanceCertificadoNulo,
} from './puertos/puertos.js';

/**
 * Spec 004: cobros, cuotas y recibos. Los hitos del cronograma (006) y el
 * avance certificado (007) llegan por puertos con implementación nula.
 */
@Module({
  imports: [
    CronogramaPuertosModule,
    ArchivosModule,
    PdfModule,
    BullModule.registerQueue({ name: COLA_COBROS }),
  ],
  controllers: [
    ComprobantesController,
    RevisionComprobantesController,
    PagosController,
    RecibosController,
    DisparadoresController,
    PlanEnCursoController,
    MorososController,
    AvanceController,
    EstadoDeCuentaController,
  ],
  providers: [
    CuotasService,
    AccesoCobros,
    ComprobantesService,
    RegistroPagos,
    PagosService,
    RecibosService,
    TrabajosCobros,
    Disparadores,
    PlanEnCursoService,
    BarridoCobros,
    MorososService,
    AvanceCobros,
    ParametrosCobros,
    EstadoDeCuentaService,
    Sena,
    AvisosPago,
    { provide: AVANCE_CERTIFICADO, useClass: AvanceCertificadoNulo },
  ],
  exports: [CuotasService, Disparadores],
})
export class CobrosModule {}
