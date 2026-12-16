/** Tipos admitidos en relevamientos (CA-5.3, CA-5.5): fotos y PDF. */
export const TIPOS_PERMITIDOS = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'application/pdf',
] as const;
export type TipoPermitido = (typeof TIPOS_PERMITIDOS)[number];

export const TAMANO_MAXIMO = 25 * 1024 * 1024;

export const esPermitido = (t: string): t is TipoPermitido =>
  (TIPOS_PERMITIDOS as readonly string[]).includes(t);

/**
 * Tipo real por los primeros bytes: el declarado por el navegador no alcanza
 * (se podría subir cualquier cosa llamándola image/png).
 */
export function tipoReal(b: Buffer): TipoPermitido | null {
  const empieza = (firma: number[], desde = 0) =>
    firma.every((x, i) => b[desde + i] === x);
  if (empieza([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (empieza([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return 'image/png';
  if (
    b.subarray(0, 4).toString('latin1') === 'RIFF' &&
    b.subarray(8, 12).toString('latin1') === 'WEBP'
  )
    return 'image/webp';
  if (b.subarray(4, 8).toString('latin1') === 'ftyp') {
    const marca = b.subarray(8, 12).toString('latin1');
    if (['heic', 'heix', 'mif1', 'msf1', 'heim', 'heis'].includes(marca))
      return 'image/heic';
  }
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

/**
 * 008 CA-1.1b: modelos de AutoCAD y SketchUp por sus primeros bytes. El SKP
 * nuevo es un ZIP: ahí manda la extensión.
 */
export function tipoDeModelo(b: Buffer, nombre = ''): string | null {
  const inicio = b.subarray(0, 64).toString('latin1');
  if (/^AC10\d\d/.test(inicio)) return 'image/vnd.dwg';
  if (inicio.startsWith('AutoCAD Binary DXF')) return 'image/vnd.dxf';
  if (/^\s*(999\r?\n[^\n]*\n\s*)?0\s*\r?\n\s*SECTION\b/.test(inicio))
    return 'image/vnd.dxf';
  if ([0xff, 0xfe, 0xff, 0x0e].every((x, i) => b[i] === x))
    return 'application/vnd.sketchup.skp';
  if (inicio.startsWith('PK\x03\x04') && /\.skp$/i.test(nombre))
    return 'application/vnd.sketchup.skp';
  return null;
}
