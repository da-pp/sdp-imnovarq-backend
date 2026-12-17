// Spec 008 CA-1.1b y CA-1.4: tipo de un archivo del diseño, su límite y si se
// ve en el visor o solo se descarga. Puro.
import type { TipoArchivoDiseno } from '../../../generated/prisma/enums.js';

export const MIMES_IMAGEN = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MIME_PDF = 'application/pdf';
/** Modelos: AutoCAD (DWG, DXF) y SketchUp (SKP); solo se descargan. */
export const MIMES_MODELO = [
  'image/vnd.dwg',
  'image/vnd.dxf',
  'application/vnd.sketchup.skp',
] as const;

export function tipoDeArchivo(mime: string): TipoArchivoDiseno | null {
  if ((MIMES_IMAGEN as readonly string[]).includes(mime)) return 'IMAGEN';
  if (mime === MIME_PDF) return 'PDF';
  if ((MIMES_MODELO as readonly string[]).includes(mime)) return 'MODELO';
  return null;
}

export type Limites = { imagenMaxBytes: number; modeloMaxBytes: number };

/** Bytes máximos para el tipo; null si el tipo no se admite. */
export function limiteDe(mime: string, l: Limites): number | null {
  const tipo = tipoDeArchivo(mime);
  if (!tipo) return null;
  return tipo === 'MODELO' ? l.modeloMaxBytes : l.imagenMaxBytes;
}

/** CA-1.4: imágenes y PDF en el visor; modelos solo descarga. */
export const enVisor = (tipo: TipoArchivoDiseno) => tipo !== 'MODELO';

/** CA-3.1: marcadores solo sobre imagen o una página de PDF existente. */
export function puntoValido(
  archivo: { tipo: TipoArchivoDiseno; paginas: number | null },
  p: { pagina?: number | null; x: number; y: number },
): boolean {
  if (archivo.tipo === 'MODELO') return false;
  if (!(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)) return false;
  if (archivo.tipo === 'IMAGEN') return p.pagina == null;
  return (
    p.pagina != null &&
    Number.isInteger(p.pagina) &&
    p.pagina >= 1 &&
    p.pagina <= (archivo.paginas ?? 0)
  );
}
