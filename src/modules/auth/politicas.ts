import type { Perfil } from '../../generated/prisma/enums.js';

/** Perfiles con 2FA obligatorio (CA-4.1). */
export const DOSFA_OBLIGATORIO: readonly Perfil[] = [
  'ARQUITECTA',
  'ADMINISTRACION',
  'SISTEMA',
];
/** Perfiles que pueden usar Google (CA-3.5, D-006). */
export const PERFILES_GOOGLE: readonly Perfil[] = ['CLIENTE', 'CONTACTO'];
