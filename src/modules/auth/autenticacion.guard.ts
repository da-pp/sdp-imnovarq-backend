import {
  type ExecutionContext,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { PUBLICO } from './sesion-actual.js';

/** Guard global: toda ruta exige sesión salvo las marcadas con @Publico(). */
@Injectable()
export class AutenticacionGuard extends AuthGuard('jwt') {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  override canActivate(ctx: ExecutionContext) {
    const publico = this.reflector.getAllAndOverride<boolean>(PUBLICO, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    return publico ? true : super.canActivate(ctx);
  }

  override handleRequest<T>(err: unknown, user: T): T {
    if (err instanceof HttpException) throw err;
    if (err || !user) throw new ErrorNegocio('NO_AUTENTICADO');
    return user;
  }
}
