import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from 'node:crypto';

/** AES-256-GCM para secretos guardados en la base (secreto TOTP). Formato: iv.tag.datos en base64url. */
export class Cifrador {
  private readonly clave: Buffer;

  constructor(secreto: string) {
    this.clave = Buffer.from(
      hkdfSync('sha256', secreto, 'innovarq', 'cifrado-secretos', 32),
    );
  }

  cifrar(texto: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.clave, iv);
    const datos = Buffer.concat([cipher.update(texto, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), datos]
      .map((b) => b.toString('base64url'))
      .join('.');
  }

  descifrar(valor: string): string {
    const [iv, tag, datos] = valor
      .split('.')
      .map((p) => Buffer.from(p, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', this.clave, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(datos), decipher.final()]).toString(
      'utf8',
    );
  }
}
