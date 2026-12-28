import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { LegajosPuertosModule } from './legajos-puertos.module.js';
import { ParametrosLegajos } from './parametros.js';

/**
 * Spec 010, grupos A y B (plan §4): legajos, documentación, ayudantes, cambios
 * de CBU, vencimientos y credenciales QR con su página pública.
 */
@Module({
  imports: [LegajosPuertosModule, ArchivosModule],
  providers: [ParametrosLegajos],
  exports: [ParametrosLegajos],
})
export class LegajosModule {}
