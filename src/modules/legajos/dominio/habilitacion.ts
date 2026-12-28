// Spec 010 (CA-1.3, CA-7.1b; H5–H8): habilitación calculada, nunca guardada. Pura.
import type { TipoDocumentoLegajo } from '../../../generated/prisma/enums.js';
import { ABIERTAS, type EstadoTarea } from '../../tareas/dominio/estados.js';
import {
  TIPOS_DOCUMENTO,
  faltantes,
  type LegajoParaCompletitud,
} from './completitud.js';

export type MotivoNoHabilitado =
  | 'LEGAJO_INCOMPLETO'
  | 'ART_VENCIDA'
  | 'SEGURO_VENCIDO'
  | 'ANTECEDENTES_VENCIDOS';

export type Habilitacion =
  | { ok: true; verificado: boolean }
  | {
      ok: false;
      verificado: true;
      motivo: MotivoNoHabilitado;
      motivos: MotivoNoHabilitado[];
    };

/** Documento actual del titular; `vencimiento` "AAAA-MM-DD". */
export type DocumentoVigencia = {
  tipo: TipoDocumentoLegajo;
  vencimiento: string;
};

const MOTIVO_VENCIDO: Record<TipoDocumentoLegajo, MotivoNoHabilitado> = {
  ART: 'ART_VENCIDA',
  SEGURO_RC: 'SEGURO_VENCIDO',
  ANTECEDENTES: 'ANTECEDENTES_VENCIDOS',
};

/** Vale hasta el día del vencimiento inclusive (H6). Fechas "AAAA-MM-DD". */
export const vigente = (vencimiento: string, dia: string) => vencimiento >= dia;

/**
 * Habilitación del contratista para trabajar en `fecha` (inicio de la tarea),
 * vista `hoy`: legajo completo y los tres documentos vigentes hoy y en `fecha`
 * (H6, H7). Un documento que falta es legajo incompleto, no vencido.
 */
export function habilitacion(
  legajo: Omit<LegajoParaCompletitud, 'documentos'>,
  documentosActuales: readonly DocumentoVigencia[],
  fecha: string,
  hoy: string,
): Habilitacion {
  const motivos: MotivoNoHabilitado[] = [];
  if (
    faltantes({ ...legajo, documentos: documentosActuales }, 'CONTRATISTA')
      .length
  )
    motivos.push('LEGAJO_INCOMPLETO');
  const desde = fecha > hoy ? fecha : hoy;
  for (const tipo of TIPOS_DOCUMENTO) {
    const doc = documentosActuales.find((d) => d.tipo === tipo);
    if (doc && !vigente(doc.vencimiento, desde))
      motivos.push(MOTIVO_VENCIDO[tipo]);
  }
  if (!motivos.length) return { ok: true, verificado: true };
  return { ok: false, verificado: true, motivo: motivos[0], motivos };
}

/**
 * "Habilitado hoy" (CA-7.1b, H8): habilitado hoy, cuenta ACTIVA y al menos una
 * ocupación del cronograma hoy en una tarea suya abierta. `estadosConTurnoHoy`:
 * estados de las tareas con ocupación hoy.
 */
export function habilitadoHoy(
  legajo: Omit<LegajoParaCompletitud, 'documentos'>,
  documentosActuales: readonly DocumentoVigencia[],
  hoy: string,
  cuenta: {
    cuentaActiva: boolean;
    estadosConTurnoHoy: readonly EstadoTarea[];
  },
): boolean {
  return (
    cuenta.cuentaActiva &&
    cuenta.estadosConTurnoHoy.some((e) => ABIERTAS.includes(e)) &&
    habilitacion(legajo, documentosActuales, hoy, hoy).ok
  );
}

/** Ayudante (CA-7.1b): activo, ART vigente hoy y su contratista habilitado hoy. */
export function ayudanteHabilitadoHoy(a: {
  activo: boolean;
  artVencimiento: string | null;
  hoy: string;
  contratistaHabilitadoHoy: boolean;
}): boolean {
  return (
    a.activo &&
    a.contratistaHabilitadoHoy &&
    a.artVencimiento != null &&
    vigente(a.artVencimiento, a.hoy)
  );
}
