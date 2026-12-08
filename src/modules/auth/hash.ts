import {
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
} from 'node:crypto';

/** Tokens opacos (refresh, links): solo se guarda su SHA-256. */
export const tokenAleatorio = () => randomBytes(32).toString('base64url');
export const sha256 = (valor: string) =>
  createHash('sha256').update(valor).digest('hex');
export const codigoNumerico = () =>
  randomInt(0, 1_000_000).toString().padStart(6, '0');

/**
 * T056: clave para seudonimizar emails en la auditoría, derivada (HKDF) de la
 * clave de cifrado con una etiqueta propia: no sirve para otra cosa.
 */
export const claveSeudonimo = (secreto: string): Buffer =>
  Buffer.from(hkdfSync('sha256', secreto, '', 'innovarq/auditoria/email', 32));

/** HMAC-SHA256: correlaciona sin permitir confirmar un email por diccionario. */
export const seudonimo = (clave: Buffer, valor: string) =>
  createHmac('sha256', clave).update(valor).digest('hex');
