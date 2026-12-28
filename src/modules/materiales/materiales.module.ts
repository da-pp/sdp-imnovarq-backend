import { Module } from '@nestjs/common';
import { MaterialesPuertosModule } from './materiales-puertos.module.js';
import { PUERTOS_MATERIALES } from './puertos/puertos.js';

/** Spec 009: pedidos de material, compras, entregas y recepción (plan §4). */
@Module({
  imports: [MaterialesPuertosModule],
  controllers: [],
  providers: [...PUERTOS_MATERIALES],
})
export class MaterialesModule {}
