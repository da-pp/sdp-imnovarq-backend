import { Injectable, Logger } from '@nestjs/common';
import type { FotosExternasPort } from '../common/puertos.js';

const TOPE_BYTES = 2 * 1024 * 1024;
const TIEMPO_MS = 5_000;
const TIPOS = new Set(['image/jpeg', 'image/png', 'image/webp']);

/**
 * Solo https a `*.googleusercontent.com`, en el puerto por defecto y sin
 * credenciales en la URL: la URL viene de un tercero (riesgo de SSRF, plan §9).
 */
export function hostPermitido(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return (
    u.protocol === 'https:' &&
    u.port === '' &&
    u.username === '' &&
    u.password === '' &&
    u.hostname.endsWith('.googleusercontent.com')
  );
}

/** Descarga la foto del perfil de Google (T045, CA-3.5). Cualquier problema → null. */
@Injectable()
export class FotosGoogle implements FotosExternasPort {
  private readonly logger = new Logger(FotosGoogle.name);

  async descargar(
    url: string,
  ): Promise<{ contenido: Buffer; tipo: string } | null> {
    if (!hostPermitido(url)) return null;
    try {
      const res = await fetch(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(TIEMPO_MS),
      });
      const tipo = (res.headers.get('content-type') ?? '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!res.ok || !TIPOS.has(tipo)) return null;
      if (Number(res.headers.get('content-length') ?? 0) > TOPE_BYTES)
        return null;
      const contenido = Buffer.from(await res.arrayBuffer());
      if (contenido.length === 0 || contenido.length > TOPE_BYTES) return null;
      return { contenido, tipo };
    } catch {
      // Sin URL ni datos personales en el log.
      this.logger.warn('No se pudo descargar la foto de Google');
      return null;
    }
  }
}
