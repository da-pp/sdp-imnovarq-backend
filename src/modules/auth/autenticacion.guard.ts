import {
  type ExecutionContext,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { PUBLICO, SESION_OPCIONAL } from './sesion-actual.js';

/** Guard global: toda ruta exige sesión salvo las marcadas con @Publico(). */
@Injectable()
export class AutenticacionGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  override async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const marca = (clave: string) =>
      this.reflector.getAllAndOverride<boolean>(clave, [
        ctx.getHandler(),
        ctx.getClass(),
      ]);
    if (!marca(PUBLICO)) return (await super.canActivate(ctx)) as boolean;
    if (marca(SESION_OPCIONAL))
      // Con sesión válida queda el usuario en la petición; si no, sigue anónima.
      await (super.canActivate(ctx) as Promise<boolean>).catch(() => false);
    return true;
  }

  override handleRequest<T>(err: unknown, user: T): T {
    if (err instanceof HttpException) throw err;
    if (err || !user) throw new ErrorNegocio('NO_AUTENTICADO');
    return user;
  }
}
