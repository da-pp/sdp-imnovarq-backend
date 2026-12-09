import type { PresupuestoParaPdf } from '../../../workers/pdf/plantillas/oscura.js';
import type { VistaCliente } from '../vistas/cliente.js';

/** Datos del PDF: siempre la vista Cliente, nunca costos (CA-12.1). */
export function paraPdf(
  v: VistaCliente,
  o: {
    cliente: string;
    firma: string;
    firmaImagen?: string;
    emitidoEn: Date;
    venceEn: Date;
    aceptacion?: PresupuestoParaPdf['aceptacion'];
  },
): PresupuestoParaPdf {
  return {
    numero: v.numero,
    version: v.version,
    emitidoEn: o.emitidoEn,
    venceEn: o.venceEn,
    cliente: o.cliente,
    objeto: v.objeto,
    direccion: v.direccion,
    tipo: v.tipo,
    moneda: v.moneda,
    ambientes: v.ambientes.map((a) => ({
      nombre: a.nombre,
      subtotal: a.subtotal,
      items: a.items.map((i) => ({
        descripcion: i.descripcion,
        unidad: i.unidad,
        cantidad: i.cantidad,
        matACargoCliente: i.matACargoCliente,
      })),
    })),
    partidas: v.partidas.map((p) => ({
      numero: p.numero,
      titulo: p.titulo,
      vinietas: p.vinietas,
      incluye: p.incluye,
      noIncluye: p.noIncluye,
      precio: p.precio,
    })),
    renglones: {
      subtotal: v.renglones.subtotal,
      imprevistos: v.renglones.imprevistos ?? undefined,
      iva: v.renglones.iva ?? undefined,
      total: v.renglones.total,
    },
    cuotas: v.cuotas.map((c) => ({
      numero: c.numero,
      monto: c.monto,
      disparador: c.disparador,
    })),
    clausulas: v.clausulas,
    firma: o.firma,
    firmaImagen: o.firmaImagen,
    aceptacion: o.aceptacion,
  };
}
