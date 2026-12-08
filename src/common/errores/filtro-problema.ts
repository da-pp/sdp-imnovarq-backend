import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  CATALOGO_ERRORES,
  type CodigoError,
  codigoPorStatus,
} from './codigos.js';
import { ErrorNegocio } from './error-negocio.js';
import type { CuerpoProblema, ErrorDeCampo } from './problema.js';

/**
 * Traduce toda excepción a RFC 9457. Las excepciones HTTP de Nest (guards,
 * pipes, throttler, 404 de rutas) reciben un código genérico; los errores no
 * previstos se registran y responden un 500 sin detalles internos.
 */
@Catch()
export class FiltroProblema implements ExceptionFilter {
  private readonly logger = new Logger(FiltroProblema.name);

  catch(excepcion: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const problema = this.aProblema(excepcion);
    problema.instance = req.originalUrl.split('?')[0];

    res.status(problema.status).type('application/problem+json').json(problema);
  }

  private aProblema(excepcion: unknown): CuerpoProblema {
    if (excepcion instanceof ErrorNegocio) {
      // Los extras van primero: no pueden pisar los miembros estándar.
      return {
        ...excepcion.extras,
        ...base(excepcion.codigo, excepcion.getStatus()),
        ...(excepcion.detalle ? { detail: excepcion.detalle } : {}),
      };
    }

    if (excepcion instanceof HttpException) {
      const status = excepcion.getStatus();
      const errores =
        status === 400 ? erroresDeValidacion(excepcion) : undefined;
      if (errores) return { ...base('VALIDACION', status), errores };
      if (status >= 500)
        this.logger.error(excepcion.stack ?? excepcion.message);
      return base(codigoPorStatus(status), status);
    }

    this.logger.error(paraElLog(excepcion));
    return base('ERROR_INTERNO', 500);
  }
}

/**
 * Texto del error para el log, sin datos personales: los errores de Prisma
 * incluyen en el mensaje los argumentos de la consulta (emails, hashes), así
 * que de ellos solo se registra el código, el modelo y los campos afectados.
 */
export function paraElLog(excepcion: unknown): string {
  if (!(excepcion instanceof Error)) return 'Error no identificado';
  if ('clientVersion' in excepcion) {
    const e = excepcion as Error & {
      code?: string;
      meta?: Record<string, unknown>;
    };
    const meta = e.meta
      ? ` ${JSON.stringify({ modelName: e.meta.modelName, target: e.meta.target })}`
      : '';
    const pila = (e.stack ?? '')
      .split('\n')
      .filter((l) => l.trimStart().startsWith('at '))
      .slice(0, 5)
      .join('\n');
    return `${e.name} ${e.code ?? ''}${meta}\n${pila}`;
  }
  return excepcion.stack ?? excepcion.message;
}

function base(codigo: CodigoError, status: number): CuerpoProblema {
  return {
    type: `urn:innovarq:error:${codigo}`,
    title: CATALOGO_ERRORES[codigo].titulo,
    status,
    codigo,
  };
}

/**
 * StandardSchemaValidationPipe responde 400 con `message` como lista de
 * "campo: mensaje". Un 400 sin esa lista (JSON mal formado) no es de validación.
 */
function erroresDeValidacion(
  excepcion: HttpException,
): ErrorDeCampo[] | undefined {
  const cuerpo = excepcion.getResponse();
  const mensajes =
    typeof cuerpo === 'object' && cuerpo !== null && 'message' in cuerpo
      ? (cuerpo as { message: unknown }).message
      : undefined;
  if (!Array.isArray(mensajes) || mensajes.length === 0) return undefined;

  return mensajes.map((m: unknown) => {
    const texto = String(m);
    const corte = texto.indexOf(': ');
    return corte > 0
      ? { campo: texto.slice(0, corte), mensaje: texto.slice(corte + 2) }
      : { campo: '', mensaje: texto };
  });
}
