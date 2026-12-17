import { tipoDeModelo, tipoReal } from './tipos.js';

describe('tipoReal', () => {
  it.each([
    [[0xff, 0xd8, 0xff, 0xe0], 'image/jpeg'],
    [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0], 'image/png'],
    [[...Buffer.from('RIFF0000WEBPVP8 ')], 'image/webp'],
    [[0, 0, 0, 24, ...Buffer.from('ftypheic')], 'image/heic'],
    [[...Buffer.from('%PDF-1.4')], 'application/pdf'],
  ])('reconoce %j como %s', (bytes, tipo) => {
    expect(tipoReal(Buffer.from(bytes))).toBe(tipo);
  });

  it('un ejecutable o un texto no es un tipo admitido', () => {
    expect(tipoReal(Buffer.from('MZ\x90\x00'))).toBeNull();
    expect(tipoReal(Buffer.from('hola'))).toBeNull();
  });
});

describe('tipoDeModelo (008 CA-1.1b)', () => {
  const b = (s: string | number[]) =>
    typeof s === 'string' ? Buffer.from(s, 'latin1') : Buffer.from(s);
  it.each([
    [b('AC1032\0\0\0\0'), 'plano.dwg', 'image/vnd.dwg'],
    [b('AutoCAD Binary DXF\r\n\x1a\0'), 'plano.dxf', 'image/vnd.dxf'],
    [b('  0\r\nSECTION\r\n  2\r\nHEADER'), 'plano.dxf', 'image/vnd.dxf'],
    [b('999\nhecho con X\n0\nSECTION\n'), 'plano.dxf', 'image/vnd.dxf'],
    [
      b([0xff, 0xfe, 0xff, 0x0e, 0x53, 0x00]),
      'casa.skp',
      'application/vnd.sketchup.skp',
    ],
    [b('PK\x03\x04resto'), 'casa.skp', 'application/vnd.sketchup.skp'],
  ])('%#: reconoce %s', (contenido, nombre, mime) => {
    expect(tipoDeModelo(contenido, nombre)).toBe(mime);
  });

  it('un ZIP que no se llama .skp, un PDF o texto cualquiera no son modelos', () => {
    expect(tipoDeModelo(b('PK\x03\x04resto'), 'algo.zip')).toBeNull();
    expect(tipoDeModelo(b('%PDF-1.7'), 'a.pdf')).toBeNull();
    expect(tipoDeModelo(b('hola'), 'a.dxf')).toBeNull();
  });
});
