import type {
  TipoAmbiente,
  TipoInmueble,
} from '../../generated/prisma/enums.js';

/** CA-5.6: lo consume la spec 005 para prellenar la ficha técnica de la obra. */
export const RELEVAMIENTO_PARA_FICHA = 'RelevamientoParaFichaPort';
export type DatosParaFicha = {
  relevamientoId: string;
  clienteId: string;
  direccion: string;
  tipoInmueble: TipoInmueble | null;
  piso: string | null;
  ascensor: boolean | null;
  superficieTotal: string | null;
  superficieIntervenir: string | null;
  estructura: string | null;
  estadoPrevio: string | null;
  servicios: Record<string, boolean> | null;
  acopio: string | null;
  reglamento: Record<string, string> | null;
  /** Ids de la tabla común `archivos` (fotos de ambientes y adjuntos). */
  archivoIds: string[];
};
export interface RelevamientoParaFichaPort {
  /** null si no existe. */
  datos(relevamientoId: string): Promise<DatosParaFicha | null>;
}

/** CA-5.7: lo consume la spec 003 para proponer los ambientes del presupuesto. */
export const AMBIENTES_PARA_PRESUPUESTO = 'AmbientesParaPresupuestoPort';
export type AmbienteParaPresupuesto = {
  ambienteId: string;
  tipo: TipoAmbiente;
  nombre: string | null;
  largo: string | null;
  ancho: string | null;
  alto: string | null;
  observaciones: string | null;
};
export interface AmbientesParaPresupuestoPort {
  /** [] si el relevamiento no existe o no tiene ambientes. */
  de(relevamientoId: string): Promise<AmbienteParaPresupuesto[]>;
}
