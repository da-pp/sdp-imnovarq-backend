import type { Perfil } from '../../../generated/prisma/client.js';

export const PESTANAS = [
  'RESUMEN',
  'PRESUPUESTO',
  'DISENO',
  'CRONOGRAMA',
  'TAREAS',
  'FOTOS',
  'PAGOS',
  'MATERIALES',
  'INCIDENCIAS',
  'DOCUMENTOS',
  'CHAT',
] as const;
export type Pestana = (typeof PESTANAS)[number];

/**
 * CA-8.1: pestañas de la carpeta por perfil (N-018), según lo que cada uno
 * lee en la matriz; Diseño solo si la obra tiene diseño. Cada módulo sigue
 * recortando lo que muestra adentro.
 */
const POR_PERFIL: Partial<Record<Perfil, readonly Pestana[]>> = {
  ARQUITECTA: PESTANAS,
  ADMINISTRACION: [
    'RESUMEN',
    'PRESUPUESTO',
    'CRONOGRAMA',
    'TAREAS',
    'PAGOS',
    'MATERIALES',
    'INCIDENCIAS',
    'DOCUMENTOS',
  ],
  // 006 (N-023): etapas y fin estimado, sin hitos.
  DISENADOR: ['RESUMEN', 'DISENO', 'CRONOGRAMA', 'FOTOS', 'DOCUMENTOS', 'CHAT'],
  CLIENTE: [
    'RESUMEN',
    'PRESUPUESTO',
    'DISENO',
    'CRONOGRAMA',
    'FOTOS',
    'PAGOS',
    'DOCUMENTOS',
    'CHAT',
  ],
  CONTACTO: [
    'RESUMEN',
    'PRESUPUESTO',
    'DISENO',
    'CRONOGRAMA',
    'FOTOS',
    'PAGOS',
    'DOCUMENTOS',
  ],
  CONTRATISTA: [
    'RESUMEN',
    'CRONOGRAMA',
    'TAREAS',
    'FOTOS',
    'MATERIALES',
    'INCIDENCIAS',
    'DOCUMENTOS',
    'CHAT',
  ],
};

export function pestanasPara(perfil: Perfil, tieneDiseno: boolean): Pestana[] {
  return (POR_PERFIL[perfil] ?? ['RESUMEN']).filter(
    (p) => p !== 'DISENO' || tieneDiseno,
  );
}

/** Ven montos (pagado contra ejecutado, próximas cuotas): quienes leen el plan de cuotas. */
export const VEN_PAGOS: readonly Perfil[] = [
  'ARQUITECTA',
  'ADMINISTRACION',
  'CLIENTE',
  'CONTACTO',
];
/** Ven el checklist pendiente: quienes leen el checklist. */
export const VEN_CHECKLIST: readonly Perfil[] = [
  'ARQUITECTA',
  'DISENADOR',
  'CLIENTE',
  'CONTACTO',
];
