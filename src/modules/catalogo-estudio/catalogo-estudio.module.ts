import { Module } from '@nestjs/common';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { ClientesModule } from '../clientes/clientes.module.js';
import { AccesoCobros } from '../cobros/acceso.js';
import { ObrasModule } from '../obras/obras.module.js';
import { AccesoCatalogoEstudio } from './acceso.js';
import { RegistroArchivosCatalogoEstudio } from './archivos/registro.js';
import { CatalogoEstudioPuertosModule } from './catalogo-estudio-puertos.module.js';
import { ProductosCatalogoEstudioController } from './productos/productos-catalogo-estudio.controller.js';
import { ProductosService } from './productos/productos.service.js';

/**
 * Spec 013 (plan §4, regla 2): catálogo del estudio independiente de las
 * selecciones, con productos y fotos, ventas con líneas y su cobro con el
 * circuito de la 004. Usa AccesoObras (005) y AccesoCobros (004) para el
 * titular o el contacto Completo. Nombres de controladores únicos (N-056).
 */
@Module({
  imports: [
    CatalogoEstudioPuertosModule,
    ObrasModule,
    ArchivosModule,
    ClientesModule,
  ],
  controllers: [ProductosCatalogoEstudioController],
  providers: [
    ProductosService,
    AccesoCobros,
    AccesoCatalogoEstudio,
    RegistroArchivosCatalogoEstudio,
  ],
})
export class CatalogoEstudioModule {}
