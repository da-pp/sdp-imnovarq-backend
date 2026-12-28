import { Module } from '@nestjs/common';
import { ParametrosCatalogoEstudio } from './parametros.js';

const PROVIDERS = [ParametrosCatalogoEstudio];

/**
 * Lo que el catálogo del estudio cumple para terminaciones (plan 013 §4). T009
 * suma `VentasCatalogoReal` y exporta VENTAS_CATALOGO (`useExisting`). Solo
 * depende de Prisma, la configuración, el outbox y la auditoría (globales), así
 * TerminacionesModule lo importa sin ciclos (como GastosClientePuertosModule).
 */
@Module({ providers: PROVIDERS, exports: PROVIDERS })
export class CatalogoEstudioPuertosModule {}
