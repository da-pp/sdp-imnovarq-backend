import { Module } from '@nestjs/common';
import { PdfModule } from '../../workers/pdf/pdf.module.js';
import { ArchivosModule } from '../archivos/archivos.module.js';
import { ClientesModule } from '../clientes/clientes.module.js';
import { AccesoCobros } from '../cobros/acceso.js';
import { ObrasModule } from '../obras/obras.module.js';
import { AccesoCatalogoEstudio } from './acceso.js';
import { RegistroArchivosCatalogoEstudio } from './archivos/registro.js';
import { AvisosCatalogoEstudio } from './avisos/avisos.service.js';
import { CatalogoEstudioPuertosModule } from './puertos/catalogo-estudio-puertos.module.js';
import { ProductosCatalogoEstudioController } from './productos/productos-catalogo-estudio.controller.js';
import { ProductosService } from './productos/productos.service.js';
import { PagosVentaCatalogoController } from './ventas/pagos-venta-catalogo.controller.js';
import { PagosVentaService } from './ventas/pagos.service.js';
import { RecibosCatalogoEstudio } from './ventas/recibos.service.js';
import { VentasCatalogoEstudioController } from './ventas/ventas-catalogo-estudio.controller.js';
import { VentasService } from './ventas/ventas.service.js';

/**
 * Spec 013 (plan §4, regla 2): catálogo del estudio independiente de las
 * selecciones, con productos y fotos, ventas con líneas y su cobro con el
 * circuito de la 004. Usa AccesoObras (005) y AccesoCobros (004) para el
 * titular o el contacto Completo; el recibo PDF usa PdfModule y el
 * DocumentoService global de la 003 (firma). Nombres de controladores únicos
 * (N-056). Las ventas las crea terminaciones por VENTAS_CATALOGO.
 */
@Module({
  imports: [
    CatalogoEstudioPuertosModule,
    ObrasModule,
    ArchivosModule,
    ClientesModule,
    PdfModule,
  ],
  controllers: [
    ProductosCatalogoEstudioController,
    VentasCatalogoEstudioController,
    PagosVentaCatalogoController,
  ],
  providers: [
    ProductosService,
    VentasService,
    PagosVentaService,
    RecibosCatalogoEstudio,
    AvisosCatalogoEstudio,
    AccesoCobros,
    AccesoCatalogoEstudio,
    RegistroArchivosCatalogoEstudio,
  ],
})
export class CatalogoEstudioModule {}
