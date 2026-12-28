// Spec 014 (plan §6.1): proyección del proveedor; nunca el modelo de Prisma.
import type { Prisma } from '../../generated/prisma/client.js';

export const INCLUDE_PROVEEDOR = {
  contactoExterno: {
    select: { id: true, nombre: true, telefono: true, email: true },
  },
  _count: { select: { presupuestos: true, encargos: true } },
} satisfies Prisma.ProveedorInclude;

export type ProveedorConUso = Prisma.ProveedorGetPayload<{
  include: typeof INCLUDE_PROVEEDOR;
}>;

export const enUso = (p: ProveedorConUso) =>
  p._count.presupuestos + p._count.encargos > 0;

export const proveedorVista = (p: ProveedorConUso) => ({
  id: p.id,
  nombre: p.nombre,
  cuit: p.cuit,
  telefono: p.telefono,
  email: p.email,
  contactoExterno: p.contactoExterno
    ? {
        id: p.contactoExterno.id,
        nombre: p.contactoExterno.nombre,
        telefono: p.contactoExterno.telefono,
        email: p.contactoExterno.email,
      }
    : null,
  notas: p.notas,
  estado: p.estado,
  enUso: enUso(p),
  version: p.version,
});
