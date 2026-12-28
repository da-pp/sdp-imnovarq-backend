import { Module } from '@nestjs/common';
import { ObrasModule } from '../obras/obras.module.js';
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
  imports: [MaterialesPuertosModule, ObrasModule],
  controllers: [PedidosController, MaterialesObraController],
  providers: [
    AccesoTareas,
    AccesoMateriales,
    PedidosMaterial,
    AvisosMateriales,
    ...PUERTOS_MATERIALES,
  ],
})
export class MaterialesModule {}
