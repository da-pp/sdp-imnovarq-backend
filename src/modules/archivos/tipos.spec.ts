import { tipoReal } from './tipos.js';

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
