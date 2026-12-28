import { Global, Module, type OnModuleDestroy, Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';
import {
  ALMACENAMIENTO,
  FOTOS_EXTERNAS,
  LEGAJOS,
  OBRAS_DE_CLIENTE,
  RELOJ,
  TAREAS_ABIERTAS,
  VERIFICADOR_GOOGLE,
} from '../common/puertos.js';
import { tipar } from '../config/configuracion.module.js';
import {
  RelojSistema,
  SinHitosDeCliente,
  VerificadorGoogle,
} from './implementaciones.js';
import { almacenamiento } from './almacenamiento.js';
import { FotosGoogle } from './fotos-externas.js';
import { LimiteRedis } from './limite-redis.js';
import { PrismaService } from './prisma.service.js';
import { REDIS } from './redis.js';
import { TareasAbiertasReal } from '../modules/tareas/puertos/implementaciones.js';
import { LegajosReal } from '../modules/legajos/puertos/implementaciones.js';

const puertos = [
  { provide: RELOJ, useClass: RelojSistema },
  { provide: VERIFICADOR_GOOGLE, useClass: VerificadorGoogle },
  // Spec 010: legajo vacío en el alta y credenciales revocadas en la baja.
  { provide: LEGAJOS, useClass: LegajosReal },
  { provide: OBRAS_DE_CLIENTE, useClass: SinHitosDeCliente },
  // Spec 007: las tareas abiertas del contratista (impiden su baja).
  { provide: TAREAS_ABIERTAS, useClass: TareasAbiertasReal },
  {
    provide: ALMACENAMIENTO,
    inject: [ConfigService],
    useFactory: almacenamiento,
  },
  { provide: FOTOS_EXTERNAS, useClass: FotosGoogle },
];

/**
 * Prisma, Redis y las implementaciones por defecto de los puertos. ClientesPort
 * lo provee el módulo de clientes (spec 002); PresupuestosDeClientePort y
 * PresupuestoAceptadoPort, el de presupuestos (spec 003).
 */
@Global()
@Module({
  providers: [
    PrismaService,
    LimiteRedis,
    {
      provide: REDIS,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new Redis(tipar(config).get('REDIS_URL', { infer: true }), {
          maxRetriesPerRequest: null,
        }),
    },
    ...puertos,
  ],
  exports: [
    PrismaService,
    LimiteRedis,
    REDIS,
    ...puertos.map((p) => p.provide),
  ],
})
export class InfraestructuraModule implements OnModuleDestroy {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit();
  }
}
