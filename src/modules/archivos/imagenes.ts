import sharp from 'sharp';

/** Imágenes de mapa de bits: las únicas con miniatura (los DWG son image/vnd.dwg). */
export const RASTER = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'];

/**
 * Recomprime sin EXIF ni otros metadatos (ubicación incluida), con la
 * orientación ya aplicada (007 CA-5.3, 008 CA-3.2).
 */
export async function sinMetadatos(
  contenido: Buffer,
  mime: string,
): Promise<Buffer> {
  const img = sharp(contenido, { failOn: 'error' }).rotate();
  if (mime === 'image/png') return img.png().toBuffer();
  if (mime === 'image/webp') return img.webp({ quality: 85 }).toBuffer();
  return img.jpeg({ quality: 85, mozjpeg: true }).toBuffer();
}
