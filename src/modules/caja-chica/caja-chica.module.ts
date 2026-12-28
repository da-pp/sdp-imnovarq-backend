import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { RegistroArchivosCajaChica } from './archivos/registro.js';
import { ParametrosCajaChica } from './parametros.js';

/**
 * Spec 011 (plan §4): fondo de caja chica por obra, gastos con recibo,
 * aprobación de la Arquitecta y reintegros de Administración. No depende de
 * otros módulos de negocio: solo de archivos, auditoría, el outbox y el reloj.
 */
@Module({
  imports: [ArchivosModule],
  providers: [ParametrosCajaChica, RegistroArchivosCajaChica],
})
export class CajaChicaModule {}
