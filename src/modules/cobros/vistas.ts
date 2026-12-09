import type {
  Comprobante,
  Cuota,
  Pago,
  Recibo,
} from '../../generated/prisma/client.js';

const dia = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
const iso = (d: Date | null) => d?.toISOString() ?? null;

/** Vistas de la API de cobros: montos como texto exacto y fechas sin hora. */
export const vistaCuota = (c: Cuota) => ({
  id: c.id,
  presupuestoId: c.presupuestoId,
  obraId: c.obraId,
  numero: c.numero,
  concepto: c.concepto,
  monto: c.monto.toFixed(2),
  moneda: c.moneda,
  estado: c.estado,
  esSena: c.esSena,
  disparadorTipo: c.disparadorTipo,
  fechaPrevista: dia(c.fechaPrevista),
  habilitadaEn: iso(c.habilitadaEn),
  pagadaEn: iso(c.pagadaEn),
  version: c.version,
});

export const vistaComprobante = (c: Comprobante) => ({
  id: c.id,
  cuotaId: c.cuotaId,
  subidoPorId: c.subidoPorId,
  montoDeclarado: c.montoDeclarado.toFixed(2),
  fecha: dia(c.fecha)!,
  archivoId: c.archivoId,
  estado: c.estado,
  motivoRechazo: c.motivoRechazo,
  revisadoPorId: c.revisadoPorId,
  revisadoEn: iso(c.revisadoEn),
  createdAt: c.createdAt.toISOString(),
});

export const vistaPago = (p: Pago) => ({
  id: p.id,
  cuotaId: p.cuotaId,
  monto: p.monto.toFixed(2),
  moneda: p.moneda,
  medio: p.medio,
  fechaAcreditacion: dia(p.fechaAcreditacion)!,
  comprobanteIds: p.comprobanteIds,
  adjuntoId: p.adjuntoId,
  registradoPorId: p.registradoPorId,
  createdAt: p.createdAt.toISOString(),
});

export const vistaRecibo = (r: Recibo) => ({
  id: r.id,
  numero: r.numero,
  pagoId: r.pagoId,
  estado: r.estado,
  pdfDisponible: r.pdfKey !== null,
  motivoAnulacion: r.motivoAnulacion,
  anuladoEn: iso(r.anuladoEn),
  reemplazadoPorId: r.reemplazadoPorId,
  createdAt: r.createdAt.toISOString(),
});

/** Campos del cliente para mostrarlo en las listas del estudio. */
export const CAMPOS_NOMBRE_CLIENTE = {
  id: true,
  nombre: true,
  apellido: true,
  razonSocial: true,
} as const;

/**
 * Cómo se nombra al cliente en las listas y avisos del estudio: la razón
 * social o nombre y apellido, como en el recibo (dos «Clara» se distinguen).
 */
export const nombreCliente = (c: {
  nombre: string;
  apellido: string;
  razonSocial: string | null;
}) => c.razonSocial ?? `${c.nombre} ${c.apellido}`.trim();

export const vistaClienteEnLista = (c: {
  id: string;
  nombre: string;
  apellido: string;
  razonSocial: string | null;
}) => ({ id: c.id, nombre: nombreCliente(c) });
