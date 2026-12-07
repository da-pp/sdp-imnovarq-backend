import type { Usuario } from '../../generated/prisma/client.js';

/** Vista de un usuario sin secretos (hash, secreto TOTP, sub de Google). */
export function usuarioPublico(u: Usuario) {
  return {
    id: u.id,
    email: u.email,
    nombre: u.nombre,
    apellido: u.apellido,
    telefono: u.telefono,
    perfil: u.perfil,
    estado: u.estado,
    matricula: u.matricula,
    firmaCargada: u.firmaKey !== null,
    dosfaConfigurado: u.dosfaMetodo !== null,
    dosfaMetodo: u.dosfaMetodo,
    googleVinculado: u.googleSub !== null,
    createdAt: u.createdAt,
  };
}
export type UsuarioPublico = ReturnType<typeof usuarioPublico>;
