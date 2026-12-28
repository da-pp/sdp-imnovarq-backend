import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { ObrasModule } from '../obras/obras.module.js';
import { RegistroArchivosMateriales } from './archivos/registro.js';
import { EventosMaterialesSinConsumidor } from './avisos/sin-consumidor.js';
import { ComprasController } from './compras/compras.controller.js';
import { ComprasMaterial } from './compras/compras.service.js';
import { ParametrosMateriales } from './parametros.js';
import { AccesoTareas } from '../tareas/acceso.js';
import { AccesoMateriales } from './acceso.js';
import { AvisosMateriales } from './avisos/avisos.service.js';
import { MaterialesPuertosModule } from './materiales-puertos.module.js';
import {
  MaterialesObraController,
  PedidosController,
} from './pedidos/pedidos.controller.js';
import { PedidosMaterial } from './pedidos/pedidos.service.js';
import { PUERTOS_MATERIALES } from './puertos/puertos.js';

/** Spec 009: pedidos de material, compras, entregas y recepción (plan §4). */
@Module({
  imports: [MaterialesPuertosModule, ObrasModule, ArchivosModule],
  controllers: [PedidosController, MaterialesObraController, ComprasController],
  providers: [
    AccesoTareas,
    AccesoMateriales,
    PedidosMaterial,
    AvisosMateriales,
    EventosMaterialesSinConsumidor,
    ParametrosMateriales,
    RegistroArchivosMateriales,
    ComprasMaterial,
    ...PUERTOS_MATERIALES,
  ],
})
export class MaterialesModule {}
