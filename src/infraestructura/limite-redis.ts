import { Inject, Injectable } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import type { Redis } from 'ioredis';
import { REDIS } from './redis.js';

type Registro = Awaited<ReturnType<ThrottlerStorage['increment']>>;

/**
 * Contador del límite de requests en Redis: todas las instancias de la API
 * comparten la misma cuenta. Ventana fija de `ttl` ms; al superar el límite
 * bloquea durante `blockDuration` ms.
 */
@Injectable()
export class LimiteRedis implements ThrottlerStorage {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async increment(
    clave: string,
    ttl: number,
    limite: number,
    bloqueo: number,
    nombre: string,
  ): Promise<Registro> {
    const cuenta = `limite:${nombre}:${clave}`;
    const bloqueada = `${cuenta}:bloqueo`;

    const restanteBloqueo = await this.redis.pttl(bloqueada);
    if (restanteBloqueo > 0) {
      return {
        totalHits: limite + 1,
        timeToExpire: Math.ceil(restanteBloqueo / 1000),
        isBlocked: true,
        timeToBlockExpire: Math.ceil(restanteBloqueo / 1000),
      };
    }

    const [[, total], [, restante]] = (await this.redis
      .multi()
      .incr(cuenta)
      .pexpire(cuenta, ttl, 'NX')
      .pttl(cuenta)
      .exec()
      .then((r) => [r![0], r![2]])) as [[null, number], [null, number]];

    const isBlocked = total > limite;
    if (isBlocked) await this.redis.set(bloqueada, '1', 'PX', bloqueo || ttl);
    const segundosBloqueo = Math.ceil((bloqueo || ttl) / 1000);
    return {
      totalHits: total,
      timeToExpire: Math.max(1, Math.ceil(restante / 1000)),
      isBlocked,
      timeToBlockExpire: isBlocked ? segundosBloqueo : 0,
    };
  }
}
