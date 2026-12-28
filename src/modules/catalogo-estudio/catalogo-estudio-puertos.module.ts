import { Module } from '@nestjs/common';
import { ParametrosCatalogoEstudio } from './parametros.js';
import { VENTAS_CATALOGO } from './puertos/ventas-catalogo.js';
import { VentasCatalogoReal } from './puertos/ventas-catalogo.real.js';

/**
 * Lo que el catálogo del estudio cumple para terminaciones (plan 013 §4,
 * §6.6): VentasCatalogoReal como VENTAS_CATALOGO (`useExisting`). Solo depende
 * de Prisma, la configuración, el outbox y la auditoría (globales), así
 * TerminacionesModule lo importa sin ciclos (como GastosClientePuertosModule).
 */
@Module({
  providers: [
    ParametrosCatalogoEstudio,
    VentasCatalogoReal,
    { provide: VENTAS_CATALOGO, useExisting: VentasCatalogoReal },
  ],
  exports: [ParametrosCatalogoEstudio, VENTAS_CATALOGO],
})
export class CatalogoEstudioPuertosModule {}
