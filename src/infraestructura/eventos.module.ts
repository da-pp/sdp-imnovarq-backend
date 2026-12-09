import { Global, Module } from '@nestjs/common';
import { OutboxModule, OutboxStorage } from '@nestjs/outbox';
import { fromPrisma, PostgresOutboxStore } from '@nestjs/outbox/postgres';
import { ReprocesoDescartes, VigiaDescartes } from './descartes.js';
import { PrismaService } from './prisma.service.js';

/**
 * Eventos de dominio con outbox transaccional (D-022): el mensaje se escribe
 * en la misma transacción que el cambio y el relay lo publica a los handlers
 * locales (@OnOutboxMessage) después del commit, con reintentos y backoff.
 * El store vive en el esquema `nest_outbox`; fuera de producción aplica sus
 * migraciones al arrancar, en producción se aplican en el despliegue
 * (`npx @nestjs/outbox migrate --url $DATABASE_URL`).
 */
@Global()
@Module({
  imports: [OutboxModule.forRoot({ relay: { pollInterval: '500ms' } })],
  providers: [
    {
      provide: PostgresOutboxStore,
      inject: [PrismaService, OutboxStorage],
      useFactory: (prisma: PrismaService, storage: OutboxStorage) =>
        new PostgresOutboxStore({ executor: fromPrisma(prisma) }, storage),
    },
    VigiaDescartes,
    ReprocesoDescartes,
  ],
  exports: [ReprocesoDescartes],
})
export class EventosModule {}
