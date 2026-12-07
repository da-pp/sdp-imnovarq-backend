import { BadRequestException } from '@nestjs/common';

/** Lanza un 400 VALIDACION con el mismo formato que el pipe global (campo: mensaje). */
export function errorDeValidacion(
  errores: { campo: string; mensaje: string }[],
): never {
  throw new BadRequestException({
    message: errores.map((e) => `${e.campo}: ${e.mensaje}`),
  });
}
