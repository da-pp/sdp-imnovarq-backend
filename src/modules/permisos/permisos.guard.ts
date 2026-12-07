import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { PermisosService } from './permisos.service.js';
import { REQUIERE, type Requisito } from './requiere.js';

/** Aplica @Requiere(recurso, accion) contra la matriz vigente (Constitución II: en el backend). */
@Injectable()
export class PermisosGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permisos: PermisosService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const requisito = this.reflector.getAllAndOverride<Requisito | undefined>(
      REQUIERE,
      [ctx.getHandler(), ctx.getClass()],
    );
    if (!requisito) return true;
    const usuario: UsuarioActual | undefined = ctx
      .switchToHttp()
      .getRequest().user;
    if (
      !usuario ||
      !(await this.permisos.permite(
        usuario.perfil,
        requisito.recurso,
        requisito.accion,
      ))
    ) {
      throw new ErrorNegocio('SIN_PERMISO');
    }
    return true;
  }
}
