import { z } from 'zod';
import { LONGITUD_MINIMA_CONTRASENA } from './contrasenas.js';

export const contrasena = z
  .string()
  .min(
    LONGITUD_MINIMA_CONTRASENA,
    `debe tener al menos ${LONGITUD_MINIMA_CONTRASENA} caracteres`,
  )
  .max(200);

// El email del login no se valida en formato: la respuesta es siempre la genérica.
export const login = z.object({
  email: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(200),
  tokenPresupuesto: z.string().min(1).optional(),
});

export const google = z.object({
  idToken: z.string().min(1),
  tokenPresupuesto: z.string().min(1).optional(),
});

export const refresh = z
  .object({ refreshToken: z.string().min(1).optional() })
  .optional();

export const configurarDosfa = z.object({
  desafio: z.string().min(1),
  metodo: z.enum(['TOTP', 'EMAIL']),
});
export const verificarDosfa = z.object({
  desafio: z.string().min(1),
  codigo: z.string().trim().min(1).max(10),
});

export const activar = z.object({
  token: z.string().min(1),
  password: contrasena,
});
export const recuperar = z.object({ email: z.string().trim().min(1).max(254) });
export const restablecer = z.object({
  token: z.string().min(1),
  password: contrasena,
});
