import type { Obra } from '../../generated/prisma/client.js';

const dia = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

export const vistaObra = (o: Obra) => ({
  id: o.id,
  nombre: o.nombre,
  clienteId: o.clienteId,
  presupuestoId: o.presupuestoId,
  estado: o.estado,
  tieneDiseno: o.tieneDiseno,
  disenadorId: o.disenadorId,
  mesesGarantia: o.mesesGarantia,
  fechaInicio: o.fechaInicio?.toISOString() ?? null,
  fechaFinEstimada: dia(o.fechaFinEstimada),
  fechaFinReal: dia(o.fechaFinReal),
  version: o.version,
  createdAt: o.createdAt.toISOString(),
});
