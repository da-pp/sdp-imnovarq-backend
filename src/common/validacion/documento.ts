import { z } from 'zod';

export const soloDigitos = (v: string) => v.replace(/[\s.-]/g, '');

const PESOS_CUIT = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];

/** CUIT/CUIL de 11 dígitos con dígito verificador (módulo 11). */
export function cuitValido(cuit: string): boolean {
  if (!/^\d{11}$/.test(cuit)) return false;
  const suma = PESOS_CUIT.reduce((s, p, i) => s + p * Number(cuit[i]), 0);
  const resto = 11 - (suma % 11);
  const verificador = resto === 11 ? 0 : resto;
  return verificador !== 10 && verificador === Number(cuit[10]);
}

export const CONDICIONES_IVA = [
  'CONSUMIDOR_FINAL',
  'MONOTRIBUTO',
  'RESPONSABLE_INSCRIPTO',
  'EXENTO',
] as const;

/**
 * Datos fiscales del cliente (CA-2.3, T046). Todo opcional; si viene el
 * número, viene su tipo. El número se guarda solo con dígitos.
 */
export const datosFiscales = z
  .strictObject({
    tipoDocumento: z.enum(['DNI', 'CUIT']).optional(),
    numero: z.string().trim().max(20).transform(soloDigitos).optional(),
    condicionIva: z.enum(CONDICIONES_IVA).optional(),
    razonSocial: z.string().trim().min(1).max(200).optional(),
  })
  .superRefine((d, ctx) => {
    if (d.numero === undefined && d.tipoDocumento === undefined) return;
    if (!d.numero) {
      ctx.addIssue({
        code: 'custom',
        path: ['numero'],
        message: 'falta el número',
      });
      return;
    }
    if (!d.tipoDocumento) {
      ctx.addIssue({
        code: 'custom',
        path: ['tipoDocumento'],
        message: 'falta el tipo',
      });
      return;
    }
    const valido =
      d.tipoDocumento === 'DNI'
        ? /^\d{7,8}$/.test(d.numero)
        : cuitValido(d.numero);
    if (!valido)
      ctx.addIssue({
        code: 'custom',
        path: ['numero'],
        message:
          d.tipoDocumento === 'DNI'
            ? 'el DNI tiene 7 u 8 dígitos'
            : 'el CUIT no es válido',
      });
  });

export type DatosFiscales = z.output<typeof datosFiscales>;
