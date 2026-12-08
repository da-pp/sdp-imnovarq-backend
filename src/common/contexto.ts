import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

export type ContextoPeticion = { ip: string | null; userAgent: string | null };

/** IP y User-Agent de la petición, para la auditoría (CA-10.1). */
export const Contexto = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): ContextoPeticion => {
    const req = ctx.switchToHttp().getRequest<Request>();
    return { ip: req.ip ?? null, userAgent: req.get('user-agent') ?? null };
  },
);
