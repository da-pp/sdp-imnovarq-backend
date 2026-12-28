// Spec 015 (plan §4): reglas puras del alta y de la gestión.
import type {
  CriticidadIncidencia,
  EstadoObra,
  Perfil,
  TipoIncidencia,
} from '../../../generated/prisma/enums.js';

const TIPOS_POR_PERFIL: Record<Perfil, readonly TipoIncidencia[]> = {
  ARQUITECTA: [
    'BLOQUEO_TAREA',
    'PROBLEMA_TECNICO',
    'RECLAMO_CLIENTE',
    'SEGURIDAD_VECINOS',
  ],
  CONTRATISTA: ['BLOQUEO_TAREA', 'PROBLEMA_TECNICO', 'SEGURIDAD_VECINOS'],
  CLIENTE: ['RECLAMO_CLIENTE'],
  CONTACTO: ['RECLAMO_CLIENTE'],
  // H2: Administración no abre; Diseñador y Sis no acceden.
  ADMINISTRACION: [],
  DISENADOR: [],
  SISTEMA: [],
};

/** CA-1.3: tipos que cada perfil puede abrir. */
export const tiposPermitidos = (perfil: Perfil): readonly TipoIncidencia[] =>
  TIPOS_POR_PERFIL[perfil];

/** CA-1.5: el cliente (y su contacto) no elige criticidad: su reclamo entra MEDIA. */
export function criticidadInicial(
  perfil: Perfil,
  pedida: CriticidadIncidencia | null | undefined,
): CriticidadIncidencia {
  if (perfil === 'CLIENTE' || perfil === 'CONTACTO') return 'MEDIA';
  return pedida ?? 'MEDIA';
}

/** Regla 5 y CA-1.6: estados de la obra en los que se abre (la garantía es de la 019). */
export const ESTADOS_OBRA_APERTURA = [
  'PENDIENTE_DE_INICIO',
  'EN_CURSO',
  'SUSPENDIDA',
] as const satisfies readonly EstadoObra[];

export const obraAdmiteApertura = (estado: EstadoObra) =>
  (ESTADOS_OBRA_APERTURA as readonly string[]).includes(estado);

/** H9: asignar, resolver, cerrar, reabrir y editar, en cualquier estado salvo CERRADA. */
export const obraAdmiteGestion = (estado: EstadoObra) => estado !== 'CERRADA';

/** RF-2: Crítica y Alta avisan en el momento; Media y Baja quedan en el panel. */
export const avisoPorCriticidad = (
  c: CriticidadIncidencia,
): 'INMEDIATO' | 'PANEL' =>
  c === 'CRITICA' || c === 'ALTA' ? 'INMEDIATO' : 'PANEL';
