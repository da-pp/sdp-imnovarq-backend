// Spec 010, RF-1 (CA-1.1, CA-1.4, H7): qué le falta a un legajo. Puro.
import type {
  CondicionIva,
  TipoDocumentoLegajo,
} from '../../../generated/prisma/enums.js';

export type PerfilLegajo = 'CONTRATISTA' | 'DISENADOR';

/** Campos de completitud, en el orden en que se muestran. */
export type CampoFaltante =
  | 'dni'
  | 'fechaNacimiento'
  | 'foto'
  | 'telefono'
  | 'cuit'
  | 'condicionIva'
  | 'banco'
  /** CBU o alias. */
  | 'cuentaBancaria'
  | 'gremios'
  | 'zona'
  | 'cantidadAyudantes'
  | TipoDocumentoLegajo;

export const TIPOS_DOCUMENTO: readonly TipoDocumentoLegajo[] = [
  'ART',
  'SEGURO_RC',
  'ANTECEDENTES',
];

/**
 * Datos planos del legajo; el teléfono es el de la cuenta (H1). `documentos`:
 * los actuales del titular (sin los de ayudantes), vencidos o no.
 */
export type LegajoParaCompletitud = {
  dni: string | null;
  fechaNacimiento: string | null;
  fotoArchivoId: string | null;
  telefono: string | null;
  cuit: string | null;
  condicionIva: CondicionIva | null;
  banco: string | null;
  cbu: string | null;
  aliasCbu: string | null;
  cantidadGremios: number;
  zona: string | null;
  cantidadAyudantes: number | null;
  documentos: readonly { tipo: TipoDocumentoLegajo }[];
};

const vacio = (v: string | null | undefined) => v == null || v.trim() === '';

/**
 * Lista de lo que falta. Contratista: identidad, fiscal y bancario, gremios,
 * zona, cantidad de ayudantes y los tres documentos (H7). Diseñador: identidad,
 * fiscal y bancario (CA-1.4). El nombre de fantasía es opcional.
 */
export function faltantes(
  legajo: LegajoParaCompletitud,
  perfil: PerfilLegajo,
): CampoFaltante[] {
  const f: CampoFaltante[] = [];
  if (vacio(legajo.dni)) f.push('dni');
  if (vacio(legajo.fechaNacimiento)) f.push('fechaNacimiento');
  if (vacio(legajo.fotoArchivoId)) f.push('foto');
  if (vacio(legajo.telefono)) f.push('telefono');
  if (vacio(legajo.cuit)) f.push('cuit');
  if (legajo.condicionIva == null) f.push('condicionIva');
  if (vacio(legajo.banco)) f.push('banco');
  if (vacio(legajo.cbu) && vacio(legajo.aliasCbu)) f.push('cuentaBancaria');
  if (perfil === 'DISENADOR') return f;
  if (legajo.cantidadGremios < 1) f.push('gremios');
  if (vacio(legajo.zona)) f.push('zona');
  if (legajo.cantidadAyudantes == null) f.push('cantidadAyudantes');
  const cargados = new Set(legajo.documentos.map((d) => d.tipo));
  for (const tipo of TIPOS_DOCUMENTO) if (!cargados.has(tipo)) f.push(tipo);
  return f;
}
