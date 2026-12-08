import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { claveSeudonimo, seudonimo } from './hash.js';

describe('seudónimo de emails en la auditoría (T056)', () => {
  const clave = claveSeudonimo('x'.repeat(32));

  it('es estable: el mismo email da el mismo valor', () => {
    expect(seudonimo(clave, 'ana@x.com')).toBe(seudonimo(clave, 'ana@x.com'));
    expect(seudonimo(clave, 'ana@x.com')).not.toBe(
      seudonimo(clave, 'beto@x.com'),
    );
  });

  it('depende de la clave del servidor y no es el SHA-256 del email', () => {
    const otra = claveSeudonimo('y'.repeat(32));
    expect(seudonimo(clave, 'ana@x.com')).not.toBe(
      seudonimo(otra, 'ana@x.com'),
    );
    expect(seudonimo(clave, 'ana@x.com')).not.toBe(
      createHash('sha256').update('ana@x.com').digest('hex'),
    );
  });

  it('la clave derivada no es el secreto de origen', () => {
    expect(claveSeudonimo('x'.repeat(32)).toString('utf8')).not.toBe(
      'x'.repeat(32),
    );
    expect(claveSeudonimo('x'.repeat(32))).toHaveLength(32);
  });
});
