import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { RELOJ, type RelojPort } from '../../common/puertos.js';
import { REDIS } from '../../infraestructura/redis.js';

const VENTANA_MS = 15 * 60_000;
const BLOQUEO_MS = 15 * 60_000;
const MAX_FALLOS = 5;

/**
 * Bloqueo temporal por email (CA-3.2): 5 fallos en 15 minutos bloquean 15 minutos.
 * Se cuenta por email exista o no la cuenta, así el bloqueo no revela cuáles existen.
 * Las marcas de tiempo vienen del RelojPort.
 */
@Injectable()
export class IntentosService {
  constructor(
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** Devuelve hasta cuándo está bloqueado, o null. */
  async bloqueadoHasta(email: string): Promise<Date | null> {
    const hasta = Number(await this.redis.get(this.claveBloqueo(email)));
    return hasta > this.reloj.ahora().getTime() ? new Date(hasta) : null;
  }

  async registrarFallo(email: string): Promise<void> {
    const ahora = this.reloj.ahora().getTime();
    const clave = this.claveFallos(email);
    await this.redis
      .multi()
      .zadd(clave, ahora, `${ahora}-${Math.random()}`)
      .zremrangebyscore(clave, 0, ahora - VENTANA_MS)
      .expire(clave, 24 * 3600)
      .exec();
    if ((await this.redis.zcard(clave)) >= MAX_FALLOS) {
      await this.redis.set(
        this.claveBloqueo(email),
        String(ahora + BLOQUEO_MS),
        'EX',
        24 * 3600,
      );
      await this.redis.del(clave);
    }
  }

  async limpiar(email: string): Promise<void> {
    await this.redis.del(this.claveFallos(email), this.claveBloqueo(email));
  }

  private claveFallos = (email: string) =>
    `login:fallos:${email.toLowerCase()}`;
  private claveBloqueo = (email: string) =>
    `login:bloqueo:${email.toLowerCase()}`;
}
