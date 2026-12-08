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

  // Spec 001 (plan §6 y §6.1)
  CREDENCIALES_INVALIDAS: {
    status: 401,
    titulo: 'Email o contraseña incorrectos',
  },
  DOSFA_REQUERIDO: { status: 401, titulo: 'Se requiere el segundo factor' },
  CODIGO_INVALIDO: { status: 401, titulo: 'Código inválido o vencido' },
  CUENTA_INHABILITADA: { status: 403, titulo: 'Cuenta inhabilitada' },
  SOPORTE_SOLO_LECTURA: {
    status: 403,
    titulo: 'El modo soporte es de solo lectura',
  },
  CUENTA_BLOQUEADA: { status: 423, titulo: 'Cuenta bloqueada temporalmente' },
  TOKEN_INVALIDO: { status: 400, titulo: 'El link es inválido o venció' },
  EMAIL_DUPLICADO: {
    status: 409,
    titulo: 'Ya existe una cuenta con ese email',
  },
  CUENTA_EXISTENTE: {
    status: 409,
    titulo: 'Ya tenés una cuenta: iniciá sesión',
  },
  ULTIMA_ARQUITECTA: {
    status: 409,
    titulo: 'Debe quedar una Arquitecta activa',
  },
  CONTRATISTA_CON_TAREAS: {
    status: 409,
    titulo: 'El contratista tiene tareas abiertas',
  },
  TRANSICION_INVALIDA: {
    status: 409,
    titulo: 'Transición de estado no permitida',
  },
  PERMISO_NO_EDITABLE: { status: 409, titulo: 'Restricción no editable' },
  METODO_INGRESO_UNICO: {
    status: 409,
    titulo: 'Debe quedar al menos un método de ingreso',
  },
  NOTIFICACION_OBLIGATORIA: {
    status: 409,
    titulo: 'Esta notificación es obligatoria',
  },

  // Spec 002
  CLIENTE_DUPLICADO: {
    status: 409,
    titulo: 'Ya hay un cliente con ese email o teléfono',
  },
  CLIENTE_NO_ACTIVO: {
    status: 409,
    titulo: 'El cliente no tiene una cuenta activa',
  },
  CLIENTE_INACTIVO: {
    status: 409,
    titulo: 'El cliente está inactivo: reactivalo primero',
  },
  CONTACTO_REQUERIDO: {
    status: 400,
    titulo: 'El cliente necesita un email o un teléfono',
  },
  ID_EN_USO: {
    status: 409,
    titulo: 'Ese id ya se usó para un alta con otros datos',
  },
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
