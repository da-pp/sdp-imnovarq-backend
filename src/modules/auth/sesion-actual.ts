import {
  applyDecorators,
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { Perfil } from '../../generated/prisma/enums.js';
import { ApiExtension } from '@nestjs/swagger';

export type UsuarioActual = {
  id: string;
  perfil: Perfil;
  email: string;
  /** Sesión del access token (no existe en modo soporte). */
  sesionId?: string;
  /** Presente cuando Sis usa un token de soporte (RF-11): `id` es el usuario observado. */
  soporte?: { solicitudId: string; actorId: string; motivo: string };
};

export const PUBLICO = 'publico';
/** Ruta sin sesión. */
export const Publico = () =>
  applyDecorators(SetMetadata(PUBLICO, true), ApiExtension('x-publico', true));

export const Actual = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): UsuarioActual =>
    ctx.switchToHttp().getRequest().user,
);

/** Quién hace la acción a efectos de auditoría. */
export const actor = (u: UsuarioActual) => u.soporte?.actorId ?? u.id;
