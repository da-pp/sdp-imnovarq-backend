import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { RegistroArchivosCajaChica } from './archivos/registro.js';
import { AvisosCajaChica } from './avisos/avisos.service.js';
import { FondosController } from './fondos/fondos.controller.js';
import { FondosService } from './fondos/fondos.service.js';
import { GastosController } from './gastos/gastos.controller.js';
import { GastosService } from './gastos/gastos.service.js';
import { ParametrosCajaChica } from './parametros.js';

/**
 * Spec 011 (plan §4): fondo de caja chica por obra, gastos con recibo,
 * aprobación de la Arquitecta y reintegros de Administración. No depende de
 * otros módulos de negocio: solo de archivos, auditoría, el outbox y el reloj.
 */
@Module({
  imports: [ArchivosModule],
  controllers: [FondosController, GastosController],
  providers: [
    ParametrosCajaChica,
    RegistroArchivosCajaChica,
    FondosService,
    GastosService,
    AvisosCajaChica,
  ],
})
export class CajaChicaModule {}
