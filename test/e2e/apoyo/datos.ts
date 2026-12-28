import { randomUUID } from 'node:crypto';
import type {
  Perfil,
  EstadoUsuario,
} from '../../../src/generated/prisma/enums.js';
import { hashContrasena } from '../../../src/modules/auth/contrasenas.js';
import type { Contexto } from './app-de-prueba.js';
import { legajoCompleto, legajoVacio } from './legajos.js';

export const CLAVE = 'clave-de-prueba-123';

export const emailUnico = (prefijo = 'u') =>
  `${prefijo}-${randomUUID()}@prueba.com`;

/** Celular argentino único en E.164 (+54 9 11 y 8 dígitos). */
export const telefonoUnico = () =>
  `+54911${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

/** Ficha de cliente directa en la base (spec 002). */
export async function crearCliente(
  ctx: Contexto,
  datos: {
    estado?: 'POTENCIAL' | 'ACTIVO' | 'INACTIVO';
    usuarioId?: string;
    email?: string | null;
    nombre?: string;
  } = {},
) {
  return ctx.prisma.cliente.create({
    data: {
      nombre: datos.nombre ?? 'Cliente',
      apellido: 'De prueba',
      email: datos.email === undefined ? emailUnico('cliente') : datos.email,
      telefonoE164: telefonoUnico(),
      estado: datos.estado ?? 'POTENCIAL',
      usuarioId: datos.usuarioId,
    },
  });
}

/** Cliente con cuenta: usuario CLIENTE activo y su ficha ACTIVO. */
export async function crearClienteConCuenta(ctx: Contexto) {
  const usuario = await crearUsuario(ctx, { perfil: 'CLIENTE' });
  const ficha = await crearCliente(ctx, {
    estado: 'ACTIVO',
    usuarioId: usuario.id,
    email: usuario.email,
  });
  return { usuario, ficha };
}

/**
 * Crea un usuario directo en la base (sin pasar por la API). Spec 010 (H24):
 * un CONTRATISTA nace con el legajo completo y vigente y un DISENADOR con el
 * legajo vacío; `legajo` lo cambia (`'ninguno'`: sin fila en `legajos`).
 */
export async function crearUsuario(
  ctx: Contexto,
  datos: {
    perfil: Perfil;
    estado?: EstadoUsuario;
    email?: string;
    password?: string | null;
    dosfaEmail?: boolean;
    googleSub?: string;
    legajo?: 'completo' | 'vacio' | 'ninguno';
  },
) {
  const password = datos.password === undefined ? CLAVE : datos.password;
  const usuario = await ctx.prisma.usuario.create({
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
  const legajo =
    datos.legajo ??
    (datos.perfil === 'CONTRATISTA'
      ? 'completo'
      : datos.perfil === 'DISENADOR'
        ? 'vacio'
        : 'ninguno');
  if (legajo === 'vacio') await legajoVacio(ctx, usuario.id);
  if (legajo !== 'completo') return usuario;
  await legajoCompleto(ctx, usuario.id, {
    perfil: datos.perfil === 'DISENADOR' ? 'DISENADOR' : 'CONTRATISTA',
  });
  // El teléfono del legajo vive en la cuenta (H1).
  return ctx.prisma.usuario.findUniqueOrThrow({ where: { id: usuario.id } });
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
