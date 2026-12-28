// Spec 009: cómo se muestran pedidos, compras y entregas a cada perfil (plan §6.4).
import type {
  Archivo,
  CompraMaterial,
  ContactoExterno,
  EntregaMaterial,
  EntregaMaterialPedido,
  FotoEntrega,
  PedidoMaterialTarea,
} from '../../generated/prisma/client.js';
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
    /** Quien lo pidió: el contratista que recibe por defecto (CA-3.2). */
    cargadoPor: p.cargadoPor,
    version: p.version,
  };
}

export const nombreDe = (u: { nombre: string; apellido?: string | null }) =>
  [u.nombre, u.apellido].filter(Boolean).join(' ');

const archivoVista = (a: Pick<Archivo, 'id' | 'nombre' | 'mime'> | null) =>
  a ? { archivoId: a.id, nombre: a.nombre, mime: a.mime } : null;

export type CompraConRelaciones = CompraMaterial & {
  comprobante: Pick<Archivo, 'id' | 'nombre' | 'mime'> | null;
  pedidos: Pick<PedidoMaterialTarea, 'id'>[];
  obra?: { nombre: string };
};

/** Compra: la ven la Arquitecta y Administración (CA-3.5). */
export function compraVista(c: CompraConRelaciones) {
  return {
    id: c.id,
    obraId: c.obraId,
    ...(c.obra && { obra: c.obra.nombre }),
    proveedor: c.proveedor,
    monto: c.monto.toFixed(2),
    moneda: c.moneda,
    paga: c.paga,
    comprobante: archivoVista(c.comprobante),
    registradaEn: c.registradaEn.toISOString(),
    pedidoIds: c.pedidos.map((p) => p.id),
    version: c.version,
  };
}

export type EntregaConRelaciones = EntregaMaterial & {
  pedidos: (EntregaMaterialPedido & { pedido: PedidoMaterialTarea })[];
  fotos: Pick<FotoEntrega, 'archivoId'>[];
  contactoExterno: Pick<ContactoExterno, 'id' | 'nombre' | 'telefono'> | null;
  factura: Pick<Archivo, 'id' | 'nombre' | 'mime'> | null;
};

/** Qué perfil mira (plan §6.4). */
export type Mirada = 'ARQ' | 'ADM' | 'CONT' | 'CLI';

/**
 * Entrega: la Arquitecta todo. Administración sin fotos de recepción. El
 * contratista sin compra ni factura. El cliente sin tareas ni pedidos: solo
 * qué llega (descripción armada con los materiales), cuándo y quién recibe.
 */
export function entregaVista(e: EntregaConRelaciones, mirada: Mirada) {
  const materiales =
    e.descripcion ?? e.pedidos.map((l) => l.pedido.material).join(', ');
  const base = {
    id: e.id,
    obraId: e.obraId,
    tipo: e.tipo,
    estado: e.estado,
    fecha: aDiaONull(e.fecha),
    desde: e.franjaDesde,
    hasta: e.franjaHasta,
    recibe: e.recibe,
    receptorUsuarioId: e.receptorUsuarioId,
    contactoExterno: e.contactoExterno,
    descripcion: materiales,
    recibidaEn: e.recibidaEn?.toISOString() ?? null,
    faltantesDetalle: e.faltantesDetalle,
    version: e.version,
  };
  if (mirada === 'CLI')
    // Del proveedor solo ve el de su compra directa (regla 1).
    return {
      ...base,
      ...(e.tipo === 'DIRECTA' && { proveedor: e.proveedor }),
      fotos: e.fotos.map((f) => f.archivoId),
    };
  const pedidos = e.pedidos.map((l) => ({
    pedidoId: l.pedidoId,
    tareaId: l.pedido.tareaId,
    material: l.pedido.material,
    cantidad: l.pedido.cantidad.toString(),
    unidad: l.pedido.unidad,
    faltante: l.faltante,
    devolver: l.devolver,
  }));
  if (mirada === 'CONT')
    return { ...base, fotos: e.fotos.map((f) => f.archivoId), pedidos };
  const completo = {
    ...base,
    pedidos,
    compraId: e.compraId,
    origenEntregaId: e.origenEntregaId,
    proveedor: e.proveedor,
    factura: archivoVista(e.factura),
    fueraReglamento: e.fueraReglamento,
    motivoFueraReglamento: e.motivoFueraReglamento,
    motivoCancelacion: e.motivoCancelacion,
  };
  return mirada === 'ADM'
    ? completo
    : { ...completo, fotos: e.fotos.map((f) => f.archivoId) };
}

/** Include de Prisma para `entregaVista`. */
export const INCLUDE_ENTREGA = {
  pedidos: { include: { pedido: true }, orderBy: { pedidoId: 'asc' } },
  fotos: { select: { archivoId: true }, orderBy: { createdAt: 'asc' } },
  contactoExterno: { select: { id: true, nombre: true, telefono: true } },
  factura: { select: { id: true, nombre: true, mime: true } },
} as const;

export const INCLUDE_COMPRA = {
  comprobante: { select: { id: true, nombre: true, mime: true } },
  pedidos: { select: { id: true }, orderBy: { createdAt: 'asc' } },
} as const;
