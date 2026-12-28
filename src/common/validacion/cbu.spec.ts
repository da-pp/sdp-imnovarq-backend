// T002 · CA-1.1b: CBU de 22 dígitos con dígitos verificadores; alias de 6 a 20 caracteres.
import { z } from 'zod';
import {
  aliasCbu,
  aliasValido,
  cbu,
  cbuValido,
  motivoAliasInvalido,
  motivoCbuInvalido,
} from './cbu.js';

describe('cbuValido', () => {
  it.each([
    '0170099220000067797370',
    '2850590940090418135201',
    '0110599520000001235579',
    '0140999801200000123456',
  ])('acepta %s', (c) => {
    expect(cbuValido(c)).toBe(true);
    expect(motivoCbuInvalido(c)).toBeNull();
  });

  it.each([
    ['2850590840090418135201', 'los dígitos verificadores no coinciden'], // primer bloque
    ['2850590940090418135202', 'los dígitos verificadores no coinciden'], // segundo bloque
    ['285059094009041813520', 'tiene que tener 22 dígitos'],
    ['28505909400904181352011', 'tiene que tener 22 dígitos'],
    ['28505909400904181352a1', 'tiene que tener 22 dígitos'],
    ['', 'tiene que tener 22 dígitos'],
  ])('rechaza %s: %s', (c, motivo) => {
    expect(cbuValido(c)).toBe(false);
    expect(motivoCbuInvalido(c)).toBe(motivo);
  });
});

describe('aliasValido', () => {
  it.each(['casa.pino', 'MARTILLO-ROJO', 'abc123', 'a.b-c.d-e.f-g.h-i.j1'])(
    'acepta %s',
    (a) => {
      expect(aliasValido(a)).toBe(true);
      expect(motivoAliasInvalido(a)).toBeNull();
    },
  );

  it.each([
    ['abcde', 'tiene que tener de 6 a 20 caracteres'],
    ['a'.repeat(21), 'tiene que tener de 6 a 20 caracteres'],
    ['casa pino', 'solo puede tener letras, números, puntos y guiones'],
    ['casa_pino', 'solo puede tener letras, números, puntos y guiones'],
    ['cañón.rojo', 'solo puede tener letras, números, puntos y guiones'],
  ])('rechaza %s: %s', (a, motivo) => {
    expect(aliasValido(a)).toBe(false);
    expect(motivoAliasInvalido(a)).toBe(motivo);
  });
});

describe('esquemas zod', () => {
  const esquema = z.strictObject({
    cbu: cbu.optional(),
    alias: aliasCbu.optional(),
  });

  it('normaliza el CBU quitando espacios, puntos y guiones', () => {
    expect(
      esquema.parse({ cbu: '2850590 9-4009.0418135201', alias: ' casa.pino ' }),
    ).toEqual({ cbu: '2850590940090418135201', alias: 'casa.pino' });
  });

  it('el error nombra el campo y el motivo sin repetir el valor', () => {
    const valor = '2850590940090418135202';
    const r = esquema.safeParse({ cbu: valor });
    expect(r.success).toBe(false);
    const issue = r.error!.issues[0]!;
    expect(issue.path).toEqual(['cbu']);
    expect(issue.message).toBe('los dígitos verificadores no coinciden');
    expect(JSON.stringify(r.error!.issues)).not.toContain(valor);
  });

  it('alias inválido con su motivo, sin el valor', () => {
    const r = esquema.safeParse({ alias: 'mi alias' });
    expect(r.success).toBe(false);
    expect(r.error!.issues[0]!.path).toEqual(['alias']);
    expect(JSON.stringify(r.error!.issues)).not.toContain('mi alias');
  });
});
