import { randomUUID } from 'node:crypto';
import type {
  Perfil,
  EstadoUsuario,
} from '../../../src/generated/prisma/enums.js';
import { hashContrasena } from '../../../src/modules/auth/contrasenas.js';
import type { Contexto } from './app-de-prueba.js';

export const CLAVE = 'clave-de-prueba-123';

export const emailUnico = (prefijo = 'u') =>
  `${prefijo}-${randomUUID()}@prueba.com`;

/** Crea un usuario directo en la base (sin pasar por la API). */
export async function crearUsuario(
  ctx: Contexto,
  datos: {
    perfil: Perfil;
    estado?: EstadoUsuario;
    email?: string;
    password?: string | null;
    dosfaEmail?: boolean;
    googleSub?: string;
  },
) {
  const password = datos.password === undefined ? CLAVE : datos.password;
  return ctx.prisma.usuario.create({
    data: {
      email: datos.email ?? emailUnico(datos.perfil.toLowerCase()),
      nombre: 'Nombre',
      apellido: 'Apellido',
      perfil: datos.perfil,
      estado: datos.estado ?? 'ACTIVA',
      passwordHash: password ? await hashContrasena(password) : null,
      dosfaMetodo: datos.dosfaEmail ? 'EMAIL' : null,
      googleSub: datos.googleSub,
    },
  });
}

/**
 * La única Arquitecta activa de la base de pruebas, compartida por todos los
 * archivos (la base solo admite una y los usuarios con auditoría no se borran).
 */
export async function arquitecta(ctx: Contexto) {
  const email = 'arquitecta@pruebas.innovarq';
  const existente = await ctx.prisma.usuario.findUnique({ where: { email } });
  if (existente) {
    if (existente.estado !== 'ACTIVA') {
      return ctx.prisma.usuario.update({
        where: { email },
        data: { estado: 'ACTIVA' },
      });
    }
    return existente;
  }
  return crearUsuario(ctx, { perfil: 'ARQUITECTA', email, dosfaEmail: true });
}
