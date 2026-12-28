import type { Perfil } from '../../generated/prisma/enums.js';

/** CA-1.5 (T048): perfiles cuyos datos de contacto Sis ve enmascarados. */
const PERFILES_PROTEGIDOS: readonly Perfil[] = ['CLIENTE', 'CONTACTO'];

/** `juana@gmail.com` → `j***@gmail.com`. */
export function enmascararEmail(email: string): string {
  const arroba = email.lastIndexOf('@');
  if (arroba < 1) return '***';
  return `${email[0]}***${email.slice(arroba)}`;
}

/** `+54 9 11 5555-4521` → `***4521`. */
export function enmascararTelefono(telefono: string | null): string | null {
  if (telefono === null) return null;
  const digitos = telefono.replace(/\D/g, '');
  return digitos.length > 4 ? `***${digitos.slice(-4)}` : '***';
}

/**
 * Spec 010 (regla 5): CBU o alias para la auditoría y los avisos, con los
 * últimos 4 caracteres a la vista. `2850590940090418135201` → `****5201`.
 */
export function enmascararCbu(valor: string | null): string | null {
  if (valor === null) return null;
  return valor.length > 4 ? `****${valor.slice(-4)}` : '****';
}

/**
 * Si quien lee es Sis (fuera del modo soporte) y el dato es de un cliente o
 * contacto, devuelve email y teléfono enmascarados. Para verlos completos hay
 * que entrar en modo soporte (RF-11), que queda auditado.
 */
export function protegerContacto<
  T extends { perfil: Perfil; email: string; telefono?: string | null },
>(dato: T, lector: { perfil: Perfil; soporte?: unknown }): T {
  if (lector.perfil !== 'SISTEMA' || lector.soporte) return dato;
  if (!PERFILES_PROTEGIDOS.includes(dato.perfil)) return dato;
  return {
    ...dato,
    email: enmascararEmail(dato.email),
    ...('telefono' in dato
      ? { telefono: enmascararTelefono(dato.telefono ?? null) }
      : {}),
  };
}
