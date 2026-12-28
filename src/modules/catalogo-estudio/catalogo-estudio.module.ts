import { Module } from '@nestjs/common';
import { CatalogoEstudioPuertosModule } from './catalogo-estudio-puertos.module.js';

/**
 * Spec 013 (plan §4, regla 2): catálogo del estudio independiente de las
 * selecciones, con productos y fotos, ventas con líneas y su cobro con el
 * circuito de la 004. Los controladores (`ProductosCatalogoEstudioController`,
 * `VentasCatalogoEstudioController`, `PagosVentaCatalogoController`, nombres
 * únicos por N-056), servicios y consumidores llegan con T008 y T009.
 */
@Module({
  imports: [CatalogoEstudioPuertosModule],
})
export class CatalogoEstudioModule {}
