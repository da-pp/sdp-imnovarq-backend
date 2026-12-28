import { z } from 'zod';
import { soloDigitos } from './documento.js';

const PESOS_BLOQUE_1 = [7, 1, 3, 9, 7, 1, 3];
const PESOS_BLOQUE_2 = [3, 9, 7, 1, 3, 9, 7, 1, 3, 9, 7, 1, 3];

/** Dígito verificador de un bloque: los pesos van sobre los dígitos previos al verificador. */
function verificador(digitos: string, pesos: number[]): number {
  const suma = pesos.reduce((s, p, i) => s + p * Number(digitos[i]), 0);
  return (10 - (suma % 10)) % 10;
}

/**
 * CA-1.1b: CBU de 22 dígitos. Bloque 1 (banco y sucursal, 8 dígitos) y bloque 2
 * (cuenta, 14 dígitos), cada uno con su dígito verificador al final.
 * Devuelve el motivo del rechazo, sin el valor (regla 5), o null si es válido.
 */
export function motivoCbuInvalido(cbu: string): string | null {
  if (!/^\d{22}$/.test(cbu)) return 'tiene que tener 22 dígitos';
  const bloque1 = cbu.slice(0, 8);
  const bloque2 = cbu.slice(8);
  if (
    verificador(bloque1, PESOS_BLOQUE_1) !== Number(bloque1[7]) ||
    verificador(bloque2, PESOS_BLOQUE_2) !== Number(bloque2[13])
  )
    return 'los dígitos verificadores no coinciden';
  return null;
}

export const cbuValido = (cbu: string) => motivoCbuInvalido(cbu) === null;

/** CA-1.1b: alias de 6 a 20 caracteres: letras, números, puntos y guiones. */
export function motivoAliasInvalido(alias: string): string | null {
  if (alias.length < 6 || alias.length > 20)
    return 'tiene que tener de 6 a 20 caracteres';
  if (!/^[A-Za-z0-9.-]+$/.test(alias))
    return 'solo puede tener letras, números, puntos y guiones';
  return null;
}

export const aliasValido = (alias: string) =>
  motivoAliasInvalido(alias) === null;

/** Campo CBU: se guarda solo con dígitos; el error nombra el motivo, no el valor. */
export const cbu = z
  .string()
  .max(40)
  .transform((v, ctx) => {
    const limpio = soloDigitos(v);
    const motivo = motivoCbuInvalido(limpio);
    if (motivo) {
      ctx.addIssue({ code: 'custom', message: motivo });
      return z.NEVER;
    }
    return limpio;
  });

/** Campo alias del CBU, recortado. */
export const aliasCbu = z
  .string()
  .max(40)
  .transform((v, ctx) => {
    const limpio = v.trim();
    const motivo = motivoAliasInvalido(limpio);
    if (motivo) {
      ctx.addIssue({ code: 'custom', message: motivo });
      return z.NEVER;
    }
    return limpio;
  });
