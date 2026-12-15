import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { permisoEfectivoDeContacto } from './alcance/contacto.js';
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
    if (!usuario || !(await this.permite(usuario, requisito))) {
      throw new ErrorNegocio('SIN_PERMISO');
    }
    return true;
  }

  /** También para quien decide el permiso en tiempo de ejecución (tus, por entidad). */
  async permite(
    usuario: UsuarioActual,
    { recurso, accion }: Requisito,
  ): Promise<boolean> {
    const matriz = await this.permisos.permite(usuario.perfil, recurso, accion);
    if (usuario.perfil !== 'CONTACTO') return matriz;
    // RF-8: el contacto parte de la matriz (columna del cliente) y su permiso la recorta.
    const permiso = await this.permisos.permisoDeContacto(usuario.id);
    if (!permiso) return false;
    return permisoEfectivoDeContacto({
      permiso,
      recurso,
      accion,
      permitidoParaCliente: matriz,
    });
  }
}
