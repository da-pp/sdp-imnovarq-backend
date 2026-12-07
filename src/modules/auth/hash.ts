import { createHash, randomBytes, randomInt } from 'node:crypto';

/** Tokens opacos (refresh, links): solo se guarda su SHA-256. */
export const tokenAleatorio = () => randomBytes(32).toString('base64url');
export const sha256 = (valor: string) =>
  createHash('sha256').update(valor).digest('hex');
export const codigoNumerico = () =>
  randomInt(0, 1_000_000).toString().padStart(6, '0');
