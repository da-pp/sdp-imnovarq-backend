import argon2 from 'argon2';

/** Spec 001, RNF: hash moderno (Argon2id) y mínimo 10 caracteres. */
export const LONGITUD_MINIMA_CONTRASENA = 10;

export async function hashContrasena(contrasena: string): Promise<string> {
  if (contrasena.length < LONGITUD_MINIMA_CONTRASENA) {
    throw new Error(
      `La contraseña debe tener al menos ${LONGITUD_MINIMA_CONTRASENA} caracteres`,
    );
  }
  return argon2.hash(contrasena, { type: argon2.argon2id });
}

export function verificarContrasena(
  hash: string,
  contrasena: string,
): Promise<boolean> {
  return argon2.verify(hash, contrasena);
}
