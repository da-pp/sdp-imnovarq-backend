import { Module } from '@nestjs/common';
import { CatalogoController } from './catalogo.controller.js';
import { CatalogoService } from './catalogo.service.js';
import { PlantillasController } from './plantillas/plantillas.controller.js';
import { PlantillasService } from './plantillas/plantillas.service.js';

/** Spec 003: catálogo (RF-1), plantillas (RF-3) y cláusulas (RF-4). */
@Module({
  controllers: [CatalogoController, PlantillasController],
  providers: [CatalogoService, PlantillasService],
  exports: [CatalogoService],
})
export class CatalogoModule {}
