import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { LegajosModule } from '../legajos/legajos.module.js';

/** Spec 010, grupo C (plan §4): pagos de tareas aprobadas, anticipos y mis cobros. */
@Module({
  imports: [LegajosModule, ArchivosModule],
})
export class PagosContratistasModule {}
