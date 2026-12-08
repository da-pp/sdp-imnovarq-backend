import type { Perfil } from '../../../src/generated/prisma/enums.js';
import type { Contexto } from './app-de-prueba.js';
import { arquitecta, CLAVE, crearUsuario } from './datos.js';

export type Sesion = {
  accessToken: string;
  cookieRefresh?: string;
  usuarioId: string;
  email: string;
  auth: { Authorization: string };
};

/** Extrae la cookie `refresh` de una respuesta. */
export function cookieRefresh(res: {
  headers: Record<string, unknown>;
}): string | undefined {
  const cookies = (res.headers['set-cookie'] as string[] | undefined) ?? [];
  return cookies.find((c) => c.startsWith('refresh='))?.split(';')[0];
}

/**
 * Inicia sesión por la API y, si hace falta, completa el 2FA por email
 * (configurándolo si es el primer ingreso).
 */
export async function iniciarSesion(
  ctx: Contexto,
  email: string,
  password = CLAVE,
): Promise<Sesion> {
  let res = await ctx
    .http()
    .post('/api/v1/auth/login')
    .send({ email, password });

  if (res.status === 401 && res.body.codigo === 'DOSFA_REQUERIDO') {
    const { desafio, configurar } = res.body;
    if (configurar) {
      const conf = await ctx
        .http()
        .post('/api/v1/auth/2fa/configurar')
        .send({ desafio, metodo: 'EMAIL' });
      if (conf.status >= 400)
        throw new Error(
          `configurar 2FA: ${conf.status} ${JSON.stringify(conf.body)}`,
        );
    }
    const codigo = ctx.dobles.notificador.ultimo(email, 'CODIGO_DOSFA').datos
      .codigo;
    res = await ctx
      .http()
      .post('/api/v1/auth/2fa/verificar')
      .send({ desafio, codigo });
  }

  if (res.status !== 200) {
    throw new Error(
      `login de ${email}: ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  return {
    accessToken: res.body.accessToken,
    cookieRefresh: cookieRefresh(res),
    usuarioId: res.body.usuario.id,
    email,
    auth: { Authorization: `Bearer ${res.body.accessToken}` },
  };
}

/** Crea un usuario activo del perfil y devuelve su sesión. */
export async function sesionComo(
  ctx: Contexto,
  perfil: Perfil,
): Promise<Sesion> {
  const usuario =
    perfil === 'ARQUITECTA'
      ? await arquitecta(ctx)
      : await crearUsuario(ctx, { perfil });
  return iniciarSesion(ctx, usuario.email);
}
