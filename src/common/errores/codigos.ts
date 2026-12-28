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
  // Spec 003 (plan §6 y §6.1)
  RUBRO_DUPLICADO: { status: 409, titulo: 'Ya hay un rubro con ese nombre' },
  ITEM_INACTIVO: {
    status: 409,
    titulo: 'El ítem del catálogo está inactivo',
  },
  PRESUPUESTO_NO_EDITABLE: {
    status: 409,
    titulo: 'El presupuesto ya no se puede editar: generá una versión nueva',
  },
  PRESUPUESTO_MODIFICADO: {
    status: 409,
    titulo: 'El presupuesto cambió mientras lo editabas: recargalo',
  },
  VARIABLE_DESCONOCIDA: {
    status: 400,
    titulo: 'La cláusula usa una variable que no existe',
  },
  VARIABLES_SIN_VALOR: {
    status: 409,
    titulo: 'Hay variables de las cláusulas sin completar',
  },
  PLANTILLA_INCOMPATIBLE: {
    status: 409,
    titulo: 'La plantilla es de otro tipo de presupuesto',
  },
  RELEVAMIENTO_DE_OTRO_CLIENTE: {
    status: 409,
    titulo: 'El relevamiento es de otro cliente',
  },
  TIPO_INCOMPATIBLE: {
    status: 409,
    titulo: 'Una obra lleva ambientes e ítems; un encargo, partidas',
  },
  SENA_REQUERIDA: {
    status: 400,
    titulo: 'La cuota 1 es la seña, con disparador al aceptar',
  },
  PLAN_NO_SUMA_TOTAL: {
    status: 409,
    titulo: 'El plan de cuotas no suma el total',
  },
  PRESUPUESTO_VACIO: {
    status: 409,
    titulo: 'El presupuesto no tiene nada para cobrar',
  },
  PRESUPUESTO_VENCIDO: { status: 409, titulo: 'El presupuesto venció' },
  PRESUPUESTO_ANULADO: { status: 409, titulo: 'El presupuesto fue anulado' },
  VERSION_REEMPLAZADA: {
    status: 409,
    titulo: 'Hay una versión más nueva de este presupuesto',
  },
  VERSION_ANTERIOR_ACEPTADA: {
    status: 409,
    titulo: 'El cliente ya aceptó la versión anterior de este presupuesto',
  },
  NO_SON_VERSIONES: {
    status: 409,
    titulo: 'Solo se comparan versiones del mismo presupuesto',
  },
  TERMINOS_REQUERIDOS: {
    status: 400,
    titulo: 'Hay que aceptar los términos',
  },
  SIN_PARTIDAS_ACEPTADAS: {
    status: 400,
    titulo: 'Elegí al menos una partida',
  },
  PARTIDA_VENCIDA: { status: 409, titulo: 'La partida venció' },
  SESION_REQUERIDA: {
    status: 401,
    titulo: 'Iniciá sesión para responder este presupuesto',
  },
  PERMISO_INSUFICIENTE: {
    status: 403,
    titulo: 'Tu acceso no permite aceptar ni pedir cambios',
  },

  // Spec 004 (plan §6)
  CUOTA_NO_HABILITADA: {
    status: 409,
    titulo: 'La cuota no está habilitada para pagarse',
  },
  MONTO_INSUFICIENTE: {
    status: 409,
    titulo: 'Lo recibido no cubre el total de la cuota',
  },
  CUOTA_PAGADA_NO_EDITABLE: {
    status: 409,
    titulo: 'Una cuota pagada o en validación no se edita',
  },
  RECIBO_ANULADO: { status: 409, titulo: 'El recibo ya está anulado' },
  CUOTA_MODIFICADA: {
    status: 409,
    titulo: 'La cuota cambió mientras la revisabas: volvé a cargarla',
  },
  COMPROBANTE_YA_REVISADO: {
    status: 409,
    titulo: 'El comprobante ya fue validado o rechazado',
  },
  ARCHIVO_INVALIDO: {
    status: 400,
    titulo: 'El archivo debe ser una imagen o un PDF de hasta 10 MB',
  },
  // Spec 005
  OBRA_MODIFICADA: {
    status: 409,
    titulo: 'La obra cambió mientras la mirabas: volvé a cargarla',
  },
  CONDICIONES_INICIO_INCUMPLIDAS: {
    status: 409,
    titulo: 'Faltan condiciones para iniciar la obra',
  },

  // Spec 006
  CRONOGRAMA_MODIFICADO: {
    status: 409,
    titulo: 'El cronograma cambió mientras lo mirabas: volvé a cargarlo',
  },
  CRONOGRAMA_YA_GENERADO: {
    status: 409,
    titulo: 'La obra ya tiene cronograma',
  },
  DEPENDENCIA_CIRCULAR: {
    status: 422,
    titulo: 'Esa dependencia forma un círculo entre tareas',
  },
  DEPENDENCIA_ENTRE_OBRAS: {
    status: 422,
    titulo: 'Las dependencias son entre tareas de la misma obra',
  },
  CONFLICTO_CONTRATISTA: {
    status: 409,
    titulo: 'El contratista ya tiene otra obra en ese turno',
  },
  TAREA_SIN_TURNOS: {
    status: 422,
    titulo: 'La tarea no entra en ningún turno disponible',
  },
  CUOTA_NO_VINCULABLE: {
    status: 422,
    titulo: 'Esa cuota no se puede vincular al hito',
  },
  HITO_YA_APROBADO: { status: 409, titulo: 'El hito ya está aprobado' },
  FERIADO_DUPLICADO: { status: 409, titulo: 'Ya hay un feriado en esa fecha' },
  // Spec 007
  CONTRATISTA_NO_HABILITADO: {
    status: 422,
    titulo:
      'El contratista no está habilitado (legajo incompleto o documentación vencida)',
  },
  REASIGNACION_REQUERIDA: {
    status: 409,
    titulo: 'La tarea ya fue enviada: para cambiar el contratista, reasignala',
  },
  TAREA_MODIFICADA: {
    status: 409,
    titulo: 'La tarea cambió mientras la mirabas; recargala',
  },
  FOTO_REQUERIDA: { status: 422, titulo: 'Subí al menos una foto' },
  // Spec 008
  DISENO_MODIFICADO: {
    status: 409,
    titulo: 'El diseño cambió mientras lo mirabas; recargalo',
  },
  CHECKLIST_INCOMPLETO: {
    status: 409,
    titulo: 'Faltan datos del checklist de este ambiente',
  },
  AMBIENTE_CERRADO: {
    status: 409,
    titulo: 'El diseño de este ambiente ya está aprobado',
  },
  VERSION_EN_CURSO: {
    status: 409,
    titulo: 'Ya hay una versión en preparación para este ambiente',
  },
  VERSION_SIN_ARCHIVOS: {
    status: 422,
    titulo: 'Subí al menos un archivo a la versión',
  },
  MATERIALES_NO_ENTREGADOS: {
    status: 409,
    titulo: 'Los materiales de la tarea todavía no se entregaron',
  },
  // Spec 009
  PEDIDO_MODIFICADO: {
    status: 409,
    titulo: 'El pedido cambió mientras lo mirabas; recargalo',
  },
  ENTREGA_MODIFICADA: {
    status: 409,
    titulo: 'La entrega cambió mientras la mirabas; recargala',
  },
  PEDIDOS_DE_OTRA_OBRA: {
    status: 422,
    titulo: 'Una compra junta pedidos de una sola obra',
  },
  FRANJA_FUERA_DE_REGLAMENTO: {
    status: 422,
    titulo: 'La franja está fuera de los horarios permitidos; indicá el motivo',
  },
  COMPROBANTE_INVALIDO: {
    status: 422,
    titulo: 'El comprobante no corresponde a esta obra',
  },
  CANTIDADES_NO_CUADRAN: {
    status: 422,
    titulo: 'Las cantidades repartidas no suman lo que tenía la tarea',
  },
  // Spec 010
  LEGAJO_MODIFICADO: {
    status: 409,
    titulo: 'El legajo cambió mientras lo mirabas; recargalo',
  },
  AYUDANTE_MODIFICADO: {
    status: 409,
    titulo: 'El ayudante cambió mientras lo mirabas; recargalo',
  },
  CAMBIO_CBU_PENDIENTE: {
    status: 409,
    titulo: 'Ya hay un cambio de CBU pendiente de confirmación',
  },
  TAREAS_DE_OTRO_CONTRATISTA: {
    status: 422,
    titulo: 'Un pago junta tareas de un solo contratista',
  },
  DESCUENTO_INVALIDO: {
    status: 422,
    titulo:
      'El descuento supera el saldo del anticipo o el total de las tareas',
  },
  COMPROBANTE_REQUERIDO: {
    status: 422,
    titulo: 'Subí el comprobante de la transferencia o el recibo firmado',
  },
  // Spec 011
  FONDO_EXISTENTE: {
    status: 409,
    titulo: 'Esta obra ya tiene un fondo; podés ampliarlo',
  },
  FONDO_MODIFICADO: {
    status: 409,
    titulo: 'El fondo cambió mientras lo mirabas; recargalo',
  },
  GASTO_MODIFICADO: {
    status: 409,
    titulo: 'El gasto cambió mientras lo mirabas; recargalo',
  },
  RESPONSABLE_INVALIDO: {
    status: 422,
    titulo:
      'El responsable tiene que ser Arquitecta, Administración o Diseñador con cuenta activa',
  },
  GASTOS_DE_OTRO_FONDO: {
    status: 422,
    titulo: 'Un reintegro junta gastos de un solo fondo',
  },
  // Spec 012
  SALDO_NO_CERO: {
    status: 409,
    titulo: 'Para cambiar la modalidad, el saldo tiene que estar en cero',
  },
  CUENTA_CLIENTE_SIN_CONFIGURAR: {
    status: 422,
    titulo: 'Configurá la cuenta del cliente en esa moneda',
  },
  APROBACION_PREVIA_REQUERIDA: {
    status: 409,
    titulo: 'Supera el umbral: hace falta la aprobación previa del cliente',
  },
  // El plan la llama SOLICITUD_INVALIDA, que ya es el 400 genérico.
  SOLICITUD_GASTO_INVALIDA: {
    status: 422,
    titulo:
      'La solicitud tiene que ser de esta cuenta, estar aprobada y sin usar',
  },
  CUENTA_MODIFICADA: {
    status: 409,
    titulo: 'La cuenta cambió mientras la mirabas; recargala',
  },
  SOLICITUD_MODIFICADA: {
    status: 409,
    titulo: 'La solicitud cambió mientras la mirabas; recargala',
  },
  MOVIMIENTO_MODIFICADO: {
    status: 409,
    titulo: 'El movimiento cambió mientras lo mirabas; recargalo',
  },
  DEVOLUCION_SUPERA_SALDO: {
    status: 422,
    titulo: 'La devolución no puede superar el saldo a favor del cliente',
  },
  // Spec 013
  SELECCION_MODIFICADA: {
    status: 409,
    titulo: 'La selección cambió mientras la mirabas; recargala',
  },
  PRODUCTO_MODIFICADO: {
    status: 409,
    titulo: 'El producto cambió mientras lo mirabas; recargalo',
  },
  PAGO_VENTA_MODIFICADO: {
    status: 409,
    titulo: 'El pago cambió mientras lo mirabas; recargalo',
  },
  VISITA_MODIFICADA: {
    status: 409,
    titulo: 'La visita cambió mientras la mirabas; recargala',
  },
  OPCION_INVALIDA: {
    status: 422,
    titulo: 'La opción no es de esta selección',
  },
  PRODUCTO_INACTIVO: {
    status: 422,
    titulo: 'Ese producto no está disponible en el catálogo',
  },
  PAGO_VENTA_EN_CURSO: {
    status: 409,
    titulo: 'Ya hay un pago de esta compra en revisión o validado',
  },
  VENTA_CON_COBRO: {
    status: 409,
    titulo: 'No se puede reabrir: la compra del catálogo ya tiene un pago',
  },
  // Spec 014
  PROVEEDOR_MODIFICADO: {
    status: 409,
    titulo: 'El proveedor cambió mientras lo mirabas; recargalo',
  },
  ENCARGO_MODIFICADO: {
    status: 409,
    titulo: 'El encargo cambió mientras lo mirabas; recargalo',
  },
  PAGO_PROVEEDOR_MODIFICADO: {
    status: 409,
    titulo: 'El pago al proveedor cambió mientras lo mirabas; recargalo',
  },
  PROVEEDOR_DUPLICADO: {
    status: 409,
    titulo: 'Ya hay un proveedor con ese CUIT',
  },
  PROVEEDOR_EN_USO: {
    status: 409,
    titulo: 'Ya se usó en un encargo: inactivalo',
  },
  PROVEEDOR_INACTIVO: {
    status: 422,
    titulo: 'Ese proveedor está inactivo',
  },
  ENCARGO_SIN_PROVEEDOR: {
    status: 409,
    titulo: 'Elegí el proveedor del encargo antes de registrar pagos',
  },
  INSTALACION_INVALIDA: {
    status: 422,
    titulo: 'La tarea no es de esta obra o está cancelada',
  },
  INSTALACION_EN_OTRO_ENCARGO: {
    status: 409,
    titulo: 'La tarea ya es la instalación de otro encargo',
  },
  // Spec 015 (RESPONSABLE_INVALIDO, FOTO_REQUERIDA y ARCHIVO_INVALIDO se reutilizan)
  INCIDENCIA_MODIFICADA: {
    status: 409,
    titulo: 'La incidencia cambió mientras la mirabas; recargala',
  },
  TIPO_INCIDENCIA_NO_PERMITIDO: {
    status: 422,
    titulo: 'No podés abrir una incidencia de ese tipo',
  },
  TAREA_INVALIDA: {
    status: 422,
    titulo: 'La tarea no es de esta obra o todavía no se asignó',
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
