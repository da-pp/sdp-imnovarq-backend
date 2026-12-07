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

/** Traduce el índice único parcial de Arquitecta activa (regla 2) a un 409. */
export function siOtraArquitectaActiva(e: unknown): never {
  const err = e as { code?: string; meta?: unknown; message?: string };
  if (
    err.code === 'P2002' &&
    JSON.stringify(err.meta ?? err.message ?? '').includes(
      'una_arquitecta_activa',
    )
  ) {
    throw new ErrorNegocio(
      'TRANSICION_INVALIDA',
      'Ya hay una Arquitecta activa',
    );
  }
  throw e;
}
