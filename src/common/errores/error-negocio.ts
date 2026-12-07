import { HttpException } from '@nestjs/common';
import { CATALOGO_ERRORES, type CodigoError } from './codigos.js';

/**
 * Error de negocio con código estable. El status sale del catálogo, así un
 * mismo código responde siempre igual.
 *
 *   throw new ErrorNegocio('ULTIMA_ARQUITECTA', 'Debe quedar una Arquitecta activa');
 */
export class ErrorNegocio extends HttpException {
  constructor(
    readonly codigo: CodigoError,
    readonly detalle?: string,
    readonly extras: Record<string, unknown> = {},
  ) {
    super(
      detalle ?? CATALOGO_ERRORES[codigo].titulo,
      CATALOGO_ERRORES[codigo].status,
    );
  }
}
