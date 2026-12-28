import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { ClientesModule } from '../clientes/clientes.module.js';
import { ObrasModule } from '../obras/obras.module.js';
import { EntregasController } from './entregas/entregas.controller.js';
import { EntregasMaterial } from './entregas/entregas.service.js';
import { RegistroArchivosMateriales } from './archivos/registro.js';
import { MaterialesObraCancelada } from './avisos/obra-cancelada.js';
import { EventosMaterialesSinConsumidor } from './avisos/sin-consumidor.js';
import { ComprasController } from './compras/compras.controller.js';
import { ComprasMaterial } from './compras/compras.service.js';
import { ParametrosMateriales } from './parametros.js';
import { AccesoTareas } from '../tareas/acceso.js';
import { AccesoMateriales } from './acceso.js';
import { AvisosMateriales } from './avisos/avisos.service.js';
import { MaterialesPuertosModule } from './materiales-puertos.module.js';
import { GastosClientePuertosModule } from '../gastos-cliente/gastos-cliente-puertos.module.js';
import {
  MaterialesObraController,
  PedidosController,
} from './pedidos/pedidos.controller.js';
import { PedidosMaterial } from './pedidos/pedidos.service.js';

/** Spec 009: pedidos de material, compras, entregas y recepción (plan §4). */
@Module({
  imports: [
    MaterialesPuertosModule,
    GastosClientePuertosModule,
    ObrasModule,
    ArchivosModule,
    ClientesModule,
  ],
  controllers: [
    PedidosController,
    MaterialesObraController,
    ComprasController,
    EntregasController,
  ],
  providers: [
    AccesoTareas,
    AccesoMateriales,
    PedidosMaterial,
    AvisosMateriales,
    EventosMaterialesSinConsumidor,
    MaterialesObraCancelada,
    ParametrosMateriales,
    RegistroArchivosMateriales,
    ComprasMaterial,
    EntregasMaterial,
  ],
})
export class MaterialesModule {}
