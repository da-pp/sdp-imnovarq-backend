/**
 * Catálogo de códigos de error estables de la API (docs/plan-tecnico/api.md).
 * El código es el contrato con los clientes: no se renombra ni se reutiliza.
 * Cada spec agrega aquí sus códigos de negocio (por ejemplo, 001: CREDENCIALES_INVALIDAS).
 */
export const CATALOGO_ERRORES = {
  VALIDACION: { status: 400, titulo: 'Datos inválidos' },
  SOLICITUD_INVALIDA: { status: 400, titulo: 'Solicitud inválida' },
  NO_AUTENTICADO: { status: 401, titulo: 'Se requiere iniciar sesión' },
  SIN_PERMISO: { status: 403, titulo: 'No tenés permiso para esta acción' },
  NO_ENCONTRADO: { status: 404, titulo: 'Recurso no encontrado' },
  CONFLICTO: { status: 409, titulo: 'Conflicto con el estado actual' },
  DEMASIADOS_INTENTOS: { status: 429, titulo: 'Demasiados intentos' },
  ERROR_INTERNO: { status: 500, titulo: 'Error interno' },
} as const satisfies Record<string, { status: number; titulo: string }>;

export type CodigoError = keyof typeof CATALOGO_ERRORES;

export const CODIGOS_ERROR = Object.keys(CATALOGO_ERRORES) as CodigoError[];

/** Código genérico para una excepción HTTP sin código de negocio. */
export function codigoPorStatus(status: number): CodigoError {
  switch (status) {
    case 401:
      return 'NO_AUTENTICADO';
    case 403:
      return 'SIN_PERMISO';
    case 404:
      return 'NO_ENCONTRADO';
    case 409:
      return 'CONFLICTO';
    case 429:
      return 'DEMASIADOS_INTENTOS';
    default:
      return status >= 500 ? 'ERROR_INTERNO' : 'SOLICITUD_INVALIDA';
  }
}
