import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import { tipar } from '../../../config/configuracion.module.js';
import { Cifrador } from '../../auth/cifrado.js';

/** SHA-256 del token: lo único que sirve para buscar (plan §4.7). */
export const hashDeToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

/**
 * Link público del presupuesto (CA-12.2, plan §4.7): token de 128 bits en
 * base64url. Se guarda su hash para buscarlo y una copia cifrada para que la
 * Arquitecta lo vuelva a copiar; el link nunca lleva ids internos.
 */
@Injectable()
export class Enlaces {
  private readonly cifrador: Cifrador;
  private readonly web: string;

  constructor(config: ConfigService) {
    const c = tipar(config);
    this.cifrador = new Cifrador(
      c.get('CIFRADO_CLAVE', { infer: true }) ??
        c.get('JWT_ACCESS_SECRET', { infer: true }),
    );
    this.web = c.get('WEB_URL', { infer: true });
  }

  nuevo() {
    const token = randomBytes(16).toString('base64url');
    return {
      token,
      tokenHash: hashDeToken(token),
      tokenCifrado: this.cifrador.cifrar(token),
      link: this.link(token),
    };
  }

  link(token: string) {
    return `${this.web}/p/${token}`;
  }

  /** El link de un presupuesto enviado, desde su copia cifrada. */
  deCifrado(tokenCifrado: string | null) {
    return tokenCifrado
      ? this.link(this.cifrador.descifrar(tokenCifrado))
      : null;
  }
}
