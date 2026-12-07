import type { Request, Response } from 'express';
import type { SesionEmitida } from './tokens.service.js';

const COOKIE = 'refresh';
const RUTA_COOKIE = '/api/v1/auth';

/** La app manda `X-Cliente: app`: recibe el refresh en el cuerpo (Constitución V). */
export const esApp = (req: Request) =>
  req.get('x-cliente')?.toLowerCase() === 'app';

/** Web: refresh en cookie httpOnly. App: en el cuerpo (plan §6.1). */
export function responderSesion(
  req: Request,
  res: Response,
  sesion: SesionEmitida,
  diasRefresh: number,
) {
  const { refreshToken, ...cuerpo } = sesion;
  if (esApp(req)) return { ...cuerpo, refreshToken };
  res.cookie(COOKIE, refreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: RUTA_COOKIE,
    maxAge: diasRefresh * 86_400_000,
  });
  return cuerpo;
}

export function borrarCookie(res: Response): void {
  res.clearCookie(COOKIE, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: RUTA_COOKIE,
  });
}

export function leerRefresh(
  req: Request,
  cuerpo?: { refreshToken?: string },
): string | undefined {
  if (esApp(req)) return cuerpo?.refreshToken;
  const cookies = req.headers.cookie?.split(';').map((c) => c.trim()) ?? [];
  const valor = cookies
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  return valor ? decodeURIComponent(valor) : undefined;
}
