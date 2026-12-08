/**
 * Tipos de notificación configurables en Mi perfil (CA-7.4). Las obligatorias
 * (plan §6.1: pagos, incidencias críticas, tareas asignadas, cambios de permisos)
 * no se pueden desactivar.
 */
export const TIPOS_NOTIFICACION = [
  { tipo: 'PAGOS', obligatoria: true },
  { tipo: 'INCIDENCIAS_CRITICAS', obligatoria: true },
  { tipo: 'TAREAS_ASIGNADAS', obligatoria: true },
  { tipo: 'CAMBIOS_PERMISOS', obligatoria: true },
  { tipo: 'MENSAJES', obligatoria: false },
  { tipo: 'AVANCES_OBRA', obligatoria: false },
  { tipo: 'APROBACIONES', obligatoria: false },
  { tipo: 'RECORDATORIOS', obligatoria: false },
] as const;

export type TipoNotificacion = (typeof TIPOS_NOTIFICACION)[number]['tipo'];
export const NOMBRES_TIPOS = TIPOS_NOTIFICACION.map((t) => t.tipo) as [
  TipoNotificacion,
  ...TipoNotificacion[],
];
