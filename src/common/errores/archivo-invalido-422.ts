import { ErrorNegocio } from './error-negocio.js';

/**
 * ARCHIVO_INVALIDO responde 400 en el catálogo de errores (004: archivo que
 * no es imagen ni PDF), pero el plan 013 (§6.2) y sus e2e piden 422 para un
 * archivo bien formado que no se puede usar (fotos de más, ajenas o usadas).
 * Mismo código, status 422: el filtro de problemas toma `getStatus()`. Está
 * en `common` porque lo usan el catálogo del estudio y terminaciones (regla 2).
 */
export class ArchivoInvalido422 extends ErrorNegocio {
  constructor(detalle?: string) {
    super('ARCHIVO_INVALIDO', detalle);
  }

  override getStatus(): number {
    return 422;
  }
}
