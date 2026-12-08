import { type PipeTransform, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { ErrorNegocio } from '../errores/error-negocio.js';

/** Id de ruta: uno que no es un UUID no existe (404, como en la 001). */
@Injectable()
export class IdPipe implements PipeTransform<string, string> {
  transform(valor: string): string {
    if (!z.uuid().safeParse(valor).success)
      throw new ErrorNegocio('NO_ENCONTRADO');
    return valor;
  }
}
