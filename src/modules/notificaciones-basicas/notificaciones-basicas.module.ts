import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NOTIFICADOR } from '../../common/puertos.js';
import { tipar } from '../../config/configuracion.module.js';
import { COLA_EMAILS, EnvioEmails, NotificadorCola } from './notificador.js';

/** Opciones de ioredis a partir de REDIS_URL (BullMQ no acepta la URL directa). */
export function conexionRedis(url: string) {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    username: u.username ? decodeURIComponent(u.username) : undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname.length > 1 ? Number(u.pathname.slice(1)) : 0,
    tls: u.protocol === 'rediss:' ? {} : undefined,
  };
}

/** Notificación mínima por email hasta la spec 018 (T032). */
@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: conexionRedis(
          tipar(config).get('REDIS_URL', { infer: true }),
        ),
      }),
    }),
    BullModule.registerQueue({ name: COLA_EMAILS }),
  ],
  providers: [{ provide: NOTIFICADOR, useClass: NotificadorCola }, EnvioEmails],
  exports: [NOTIFICADOR],
})
export class NotificacionesBasicasModule {}
