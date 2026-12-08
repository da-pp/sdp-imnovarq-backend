import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { z } from 'zod';

/**
 * Teléfono a E.164 (spec 002, CA-1.2): los números sin código de país se
 * toman como argentinos. Devuelve null si no puede ser un teléfono.
 */
export function aE164(valor: string): string | null {
  const numero = parsePhoneNumberFromString(valor, 'AR');
  return numero?.isPossible() ? numero.number : null;
}

/** Campo de teléfono que se valida y se guarda normalizado. */
export const telefonoE164 = z
  .string()
  .trim()
  .max(30)
  .transform((v, ctx) => {
    const e164 = aE164(v);
    if (!e164) {
      ctx.addIssue({ code: 'custom', message: 'el teléfono no es válido' });
      return z.NEVER;
    }
    return e164;
  });
