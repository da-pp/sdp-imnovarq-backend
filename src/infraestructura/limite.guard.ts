import { type ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerLimitDetail } from '@nestjs/throttler';
import type { Response } from 'express';

/** Igual que ThrottlerGuard, y además envía la cabecera estándar Retry-After. */
@Injectable()
export class LimiteGuard extends ThrottlerGuard {
  protected override async throwThrottlingException(
    context: ExecutionContext,
    detalle: ThrottlerLimitDetail,
  ): Promise<void> {
    const segundos = detalle.timeToBlockExpire || detalle.timeToExpire;
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Retry-After', Math.max(1, segundos));
    return super.throwThrottlingException(context, detalle);
  }
}
