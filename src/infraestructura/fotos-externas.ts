import { Injectable, Logger } from '@nestjs/common';
import type { FotosExternasPort } from '../common/puertos.js';

const TOPE_BYTES = 2 * 1024 * 1024;
const TIEMPO_MS = 5_000;
const TIPOS = new Set(['image/jpeg', 'image/png', 'image/webp']);

const empieza = (b: Buffer, firma: number[], desde = 0) =>
  b.length >= desde + firma.length && firma.every((x, i) => b[desde + i] === x);

/** T055: los bytes iniciales tienen que coincidir con el tipo declarado. */
export function coincideConTipo(b: Buffer, tipo: string): boolean {
  switch (tipo) {
    case 'image/jpeg':
      return empieza(b, [0xff, 0xd8, 0xff]);
    case 'image/png':
      return empieza(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'image/webp':
      return (
        empieza(b, [0x52, 0x49, 0x46, 0x46]) &&
        empieza(b, [0x57, 0x45, 0x42, 0x50], 8)
      );
    default:
      return false;
  }
}

/** Lee el cuerpo cortando apenas pasa el tope (T055): null si lo supera. */
async function leerConTope(res: Response): Promise<Buffer | null> {
  if (!res.body) return null;
  const lector = res.body.getReader();
  const trozos: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > TOPE_BYTES) {
      await lector.cancel();
      return null;
    }
    trozos.push(value);
  }
  return Buffer.concat(trozos);
}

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
      if (
        !res.ok ||
        !TIPOS.has(tipo) ||
        Number(res.headers.get('content-length') ?? 0) > TOPE_BYTES
      ) {
        // T058: libera la conexión en vez de esperar al GC o al timeout.
        await res.body?.cancel().catch(() => undefined);
        return null;
      }
      const contenido = await leerConTope(res);
      if (!contenido || !coincideConTipo(contenido, tipo)) return null;
      return { contenido, tipo };
    } catch {
      // Sin URL ni datos personales en el log.
      this.logger.warn('No se pudo descargar la foto de Google');
      return null;
    }
  }
}
