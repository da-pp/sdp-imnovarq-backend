import { Module } from '@nestjs/common';
import { PdfModule } from '../../workers/pdf/pdf.module.js';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { ClientesModule } from '../clientes/clientes.module.js';
import { AccesoCobros } from '../cobros/acceso.js';
import { ObrasModule } from '../obras/obras.module.js';
import { AccesoGastosCliente } from './acceso.js';
import { RegistroArchivosGastosCliente } from './archivos/registro.js';
import { AvisosGastosCliente } from './avisos/avisos.service.js';
import { CuentasClienteController } from './cuentas/cuentas.controller.js';
import { CuentasService } from './cuentas/cuentas.service.js';
import { GastosDelClienteController } from './gastos/gastos.controller.js';
import { GastosService } from './gastos/gastos.service.js';
import { MovimientosClienteController } from './movimientos/movimientos.controller.js';
import { MovimientosService } from './movimientos/movimientos.service.js';
import { RecibosGastosCliente } from './movimientos/recibos.service.js';
import { SolicitudesClienteController } from './solicitudes/solicitudes.controller.js';
import { SolicitudesService } from './solicitudes/solicitudes.service.js';
import { GastosClientePuertosModule } from './gastos-cliente-puertos.module.js';

/**
 * Spec 012 (plan §4): cuenta del cliente por obra y moneda, solicitudes de
 * aprobación, gastos con o sin ticket, pagos y depósitos con el circuito de la
 * 004 y devoluciones. Usa AccesoObras (005, como la 009) y AccesoCobros (004)
 * para el titular o el contacto Completo; el recibo PDF usa PdfModule y el
 * DocumentoService global de la 003 (firma).
 */
@Module({
  imports: [
    GastosClientePuertosModule,
    ObrasModule,
    ArchivosModule,
    ClientesModule,
    PdfModule,
  ],
  controllers: [
    CuentasClienteController,
    SolicitudesClienteController,
    GastosDelClienteController,
    MovimientosClienteController,
  ],
  providers: [
    CuentasService,
    SolicitudesService,
    GastosService,
    MovimientosService,
    RecibosGastosCliente,
    AccesoCobros,
    AccesoGastosCliente,
    RegistroArchivosGastosCliente,
    AvisosGastosCliente,
  ],
})
export class GastosClienteModule {}
