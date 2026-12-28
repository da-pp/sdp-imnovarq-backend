import type {
  AccionPermiso,
  PermisoContacto,
} from '../../../generated/prisma/enums.js';

/**
 * Permiso efectivo de un contacto adicional del cliente (RF-8). Parte de lo que
 * la matriz permite al cliente y lo recorta según el permiso del contacto:
 * - Solo lectura: ve lo mismo que el cliente, sin aceptar, aprobar, pagar ni pedir cambios (CA-8.1).
 * - Completo: además aprueba y sube comprobantes (CA-8.2), registra y recibe
 *   las compras directas del cliente (009, plan §6.3) y abre reclamos (015, N-078).
 * - Nunca usa el chat (CA-8.4).
 */
export function permisoEfectivoDeContacto(p: {
  permiso: PermisoContacto;
  recurso: string;
  accion: AccionPermiso;
  permitidoParaCliente: boolean;
}): boolean {
  if (p.recurso === 'chat' || p.recurso.startsWith('chat-')) return false;
  if (!p.permitidoParaCliente) return false;
  if (p.accion === 'LEER') return true;
  if (p.permiso === 'SOLO_LECTURA') return false;
  if (p.accion === 'APROBAR') return true;
  return (
    p.recurso === 'comprobantes-recibos' ||
    p.recurso === 'entregas' ||
    p.recurso === 'reclamos-cliente'
  );
}
