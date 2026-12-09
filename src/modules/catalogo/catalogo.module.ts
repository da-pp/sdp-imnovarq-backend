import { Module } from '@nestjs/common';
import { AumentosController } from './aumentos/aumentos.controller.js';
import { AumentosService } from './aumentos/aumentos.service.js';
import { CatalogoController } from './catalogo.controller.js';
import { CatalogoService } from './catalogo.service.js';
import { PlantillasController } from './plantillas/plantillas.controller.js';
import { PlantillasService } from './plantillas/plantillas.service.js';

/** Spec 003: catálogo (RF-1), aumentos (RF-2), plantillas (RF-3) y cláusulas (RF-4). */
@Module({
  controllers: [CatalogoController, PlantillasController, AumentosController],
  providers: [CatalogoService, PlantillasService, AumentosService],
  exports: [CatalogoService],
})
export class CatalogoModule {}
