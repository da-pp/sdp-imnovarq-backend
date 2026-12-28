import { Module } from '@nestjs/common';
import { CatalogoEstudioPuertosModule } from '../catalogo-estudio/catalogo-estudio-puertos.module.js';
import { ParametrosTerminaciones } from './parametros.js';

/**
 * Spec 013 (plan §4): selecciones de terminaciones con opciones libres o del
 * catálogo (por el puerto VENTAS_CATALOGO), comentarios, estado de compra,
 * visitas de compras y lista consolidada. Los controladores
 * (`SeleccionesTerminacionesController`, `VisitasComprasController`,
 * `ListaComprasObraController`, nombres únicos por N-056), servicios,
 * consumidores y el barrido llegan con T010 a T012.
 */
@Module({
  imports: [CatalogoEstudioPuertosModule],
  providers: [ParametrosTerminaciones],
})
export class TerminacionesModule {}
