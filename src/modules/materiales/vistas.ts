// Spec 009: cómo se muestran pedidos, compras y entregas a cada perfil (plan §6.4).
import type { PedidoMaterialTarea } from '../../generated/prisma/client.js';
import { aDiaONull } from '../cronograma/dias.js';

export type PedidoVista = ReturnType<typeof pedidoVista>;

/** Un pedido: nunca lleva montos, para nadie. */
export function pedidoVista(p: PedidoMaterialTarea) {
  return {
    id: p.id,
    tareaId: p.tareaId,
    obraId: p.obraId,
    material: p.material,
    cantidad: p.cantidad.toString(),
    cantidadOriginal: p.cantidadOriginal?.toString() ?? null,
    unidad: p.unidad,
    fechaNecesaria: aDiaONull(p.fechaNecesaria)!,
    nota: p.nota,
    estado: p.estado,
    motivoRechazo: p.motivoRechazo,
    version: p.version,
  };
}

export const nombreDe = (u: { nombre: string; apellido?: string | null }) =>
  [u.nombre, u.apellido].filter(Boolean).join(' ');
