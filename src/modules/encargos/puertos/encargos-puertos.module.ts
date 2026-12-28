import { Module } from '@nestjs/common';
import { ENTREGAS_ENCARGO } from '../../cronograma/puertos/puertos.js';
import { ParametrosEncargos } from '../parametros.js';
import { EntregasEncargoReal } from './entregas-encargo.real.js';

const PROVIDERS = [
  ParametrosEncargos,
  { provide: ENTREGAS_ENCARGO, useClass: EntregasEncargoReal },
];

/**
 * Lo que encargos cumple para otros módulos (plan 014 §4, §6.6): los
 * parámetros (el registro `partida-plano` de presupuestos usa el mismo tamaño
 * máximo) y ENTREGAS_ENCARGO para el cronograma (restricción de la
 * instalación, hitos y semana). Solo depende de Prisma y la configuración
 * (globales), así CronogramaModule lo importa sin ciclos (como
 * MaterialesPuertosModule).
 */
@Module({
  providers: PROVIDERS,
  exports: [ParametrosEncargos, ENTREGAS_ENCARGO],
})
export class EncargosPuertosModule {}
