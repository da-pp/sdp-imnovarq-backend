// Spec 014 (H5, plan §4): la instalación de un encargo son las tareas con
// partida entre las partidas aceptadas de su presupuesto (las genera la 006 en
// el principal) más las vinculadas a mano (`encargo_instalaciones`).
import type { Prisma } from '../../generated/prisma/client.js';

type Db = Prisma.TransactionClient;

/** Tareas de instalación por encargo (sin repetir). */
export async function tareasDeInstalacion(
  db: Db,
  encargos: readonly { id: string; presupuestoId: string }[],
): Promise<Map<string, string[]>> {
  const r = new Map<string, Set<string>>(
    encargos.map((e) => [e.id, new Set<string>()]),
  );
  if (encargos.length === 0) return new Map();
  const porPresupuesto = new Map(encargos.map((e) => [e.presupuestoId, e.id]));
  const [dePartida, manuales] = await Promise.all([
    db.tarea.findMany({
      where: {
        partida: {
          presupuestoId: { in: [...porPresupuesto.keys()] },
          estado: 'ACEPTADA',
        },
      },
      select: { id: true, partida: { select: { presupuestoId: true } } },
    }),
    db.encargoInstalacion.findMany({
      where: { encargoId: { in: encargos.map((e) => e.id) } },
      select: { encargoId: true, tareaId: true },
    }),
  ]);
  for (const t of dePartida) {
    const e = t.partida && porPresupuesto.get(t.partida.presupuestoId);
    if (e) r.get(e)?.add(t.id);
  }
  for (const m of manuales) r.get(m.encargoId)?.add(m.tareaId);
  return new Map([...r].map(([k, v]) => [k, [...v]]));
}

/** Contratistas con la asignación vigente (abierta) de alguna de las tareas. */
export async function contratistasDe(
  db: Db,
  tareaIds: readonly string[],
): Promise<{ id: string; email: string; nombre: string }[]> {
  if (tareaIds.length === 0) return [];
  const ts = await db.tarea.findMany({
    where: {
      id: { in: [...tareaIds] },
      asignacionVigente: { is: { cerradaEn: null } },
    },
    select: {
      asignacionVigente: {
        select: {
          contratista: { select: { id: true, email: true, nombre: true } },
        },
      },
    },
  });
  const m = new Map<string, { id: string; email: string; nombre: string }>();
  for (const t of ts) {
    const c = t.asignacionVigente?.contratista;
    if (c) m.set(c.id, c);
  }
  return [...m.values()];
}
