import { type ExecutionContext, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import type { Request } from 'express';
import { tipar } from '../config/configuracion.module.js';
import { LimiteRedis } from './limite-redis.js';

const MINUTO_MS = 60_000;

/** Rutas de acceso con límite propio: probar contraseñas, códigos o links. */
const RUTAS_ACCESO =
  /^\/api\/v1\/auth\/(login|google|recuperar|restablecer|activar|registro-cliente|2fa\/)/;

/** Links públicos (presupuesto 003, credencial QR 010): adivinar tokens tiene su límite. */
const RUTAS_LINK = /^\/api\/v1\/publico\/(presupuestos|credenciales)\//;

const ruta = (ctx: ExecutionContext) =>
  ctx.switchToHttp().getRequest<Request>().originalUrl.split('?')[0];

/**
 * Límite de requests por IP (T037), con contador en Redis:
 * - `general`: toda la API;
 * - `acceso`: login, Google, 2FA, activación, recuperación y registro, juntos;
 * - `link`: el link público del presupuesto (T046 de la 003).
 * El bloqueo por email del login (CA-3.2) es aparte y sigue vigente.
 */
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService, LimiteRedis],
      useFactory: (config: ConfigService, storage: LimiteRedis) => {
        const c = tipar(config);
        return {
          storage,
          // Un contador por IP y por límite, no por ruta.
          generateKey: (_ctx, ip, nombre) => `${nombre}:${ip}`,
          getTracker: (req) => (req as Request).ip ?? 'desconocida',
          throttlers: [
            {
              name: 'general',
              ttl: MINUTO_MS,
              limit: c.get('THROTTLE_LIMITE_GENERAL', { infer: true }),
            },
            {
              name: 'acceso',
              ttl: MINUTO_MS,
              limit: c.get('THROTTLE_LIMITE_AUTH', { infer: true }),
              blockDuration: 5 * MINUTO_MS,
              skipIf: (ctx) => !RUTAS_ACCESO.test(ruta(ctx)),
            },
            {
              name: 'link',
              ttl: MINUTO_MS,
              limit: c.get('THROTTLE_LIMITE_LINK', { infer: true }),
              skipIf: (ctx) => !RUTAS_LINK.test(ruta(ctx)),
            },
          ],
        };
      },
    }),
  ],
})
export class LimiteModule {}
