import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { CatalogoEstudioPuertosModule } from '../catalogo-estudio/catalogo-estudio-puertos.module.js';
import { ClientesModule } from '../clientes/clientes.module.js';
import { AccesoCobros } from '../cobros/acceso.js';
import { ObrasModule } from '../obras/obras.module.js';
import { AccesoTerminaciones } from './acceso.js';
import { RegistroArchivosTerminaciones } from './archivos/registro.js';
import { AvisosTerminaciones } from './avisos/avisos.service.js';
import { ParametrosTerminaciones } from './parametros.js';
import { SeleccionesTerminacionesController } from './selecciones/selecciones-terminaciones.controller.js';
import { SeleccionesService } from './selecciones/selecciones.service.js';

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
  ],
  controllers: [SeleccionesTerminacionesController],
  providers: [
    ParametrosTerminaciones,
    AccesoCobros,
    AccesoTerminaciones,
    RegistroArchivosTerminaciones,
    SeleccionesService,
    AvisosTerminaciones,
  ],
})
export class TerminacionesModule {}
