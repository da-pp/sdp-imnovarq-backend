import type { Comprobante, Cuota } from '../../generated/prisma/client.js';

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
