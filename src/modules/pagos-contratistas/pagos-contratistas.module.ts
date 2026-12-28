import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { LegajosModule } from '../legajos/legajos.module.js';
import { TareasModule } from '../tareas/tareas.module.js';
import { AnticiposController } from './anticipos/anticipos.controller.js';
import { AnticiposService } from './anticipos/anticipos.service.js';
import { RegistroArchivosPagos } from './archivos/registro.js';
import { AvisosPagosContratistas } from './avisos/avisos.service.js';
import { MisCobrosController } from './mis-cobros/mis-cobros.controller.js';
import { MisCobrosService } from './mis-cobros/mis-cobros.service.js';
import { PagosContratistasController } from './pagos/pagos.controller.js';
import { PagosContratistasService } from './pagos/pagos.service.js';

/**
 * Spec 010, grupo C (plan §4): pagos de tareas aprobadas, anticipos y mis
 * cobros. El pago pasa las tareas a Pagada con `PagosTareas.marcarPagadas`
 * (007) dentro de su transacción.
 */
@Module({
  imports: [LegajosModule, ArchivosModule, TareasModule],
  controllers: [
    PagosContratistasController,
    AnticiposController,
    MisCobrosController,
  ],
  providers: [
    RegistroArchivosPagos,
    PagosContratistasService,
    AnticiposService,
    MisCobrosService,
    AvisosPagosContratistas,
  ],
})
export class PagosContratistasModule {}
