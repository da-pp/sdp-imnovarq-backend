import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { CatalogoEstudioPuertosModule } from '../catalogo-estudio/puertos/catalogo-estudio-puertos.module.js';
import { ClientesModule } from '../clientes/clientes.module.js';
import { AccesoCobros } from '../cobros/acceso.js';
import { ObrasModule } from '../obras/obras.module.js';
import { AccesoTerminaciones } from './acceso.js';
import { RegistroArchivosTerminaciones } from './archivos/registro.js';
import { AvisosTerminaciones } from './avisos/avisos.service.js';
import {
  BarridoTerminaciones,
  TrabajosTerminaciones,
} from './avisos/barrido.js';
import { COLA_TERMINACIONES } from './eventos.js';
import { ListaComprasObraController } from './lista/lista-compras-obra.controller.js';
import { ListaComprasService } from './lista/lista.service.js';
import { ParametrosTerminaciones } from './parametros.js';
import { SeleccionesTerminacionesController } from './selecciones/selecciones-terminaciones.controller.js';
import { SeleccionesService } from './selecciones/selecciones.service.js';
import { VisitasComprasController } from './visitas/visitas-compras.controller.js';
import { VisitasService } from './visitas/visitas.service.js';

/**
 * Spec 013 (plan §4): selecciones de terminaciones con opciones libres o del
 * catálogo (por el puerto VENTAS_CATALOGO), comentarios, estado de compra,
 * visitas de compras y lista consolidada. Usa AccesoObras (005) y
 * AccesoCobros (004) para el titular o el contacto Completo. Nombres de
 * controladores únicos (N-056).
 */
@Module({
  imports: [
    CatalogoEstudioPuertosModule,
    ObrasModule,
    ArchivosModule,
    ClientesModule,
    BullModule.registerQueue({ name: COLA_TERMINACIONES }),
  ],
  controllers: [
    SeleccionesTerminacionesController,
    VisitasComprasController,
    ListaComprasObraController,
  ],
  providers: [
    ParametrosTerminaciones,
    AccesoCobros,
    AccesoTerminaciones,
    RegistroArchivosTerminaciones,
    SeleccionesService,
    AvisosTerminaciones,
    VisitasService,
    BarridoTerminaciones,
    TrabajosTerminaciones,
    ListaComprasService,
  ],
})
export class TerminacionesModule {}
