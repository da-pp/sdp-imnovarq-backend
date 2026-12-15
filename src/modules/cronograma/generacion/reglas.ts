/**
 * Propuesta inicial del cronograma desde el presupuesto aceptado (spec 006,
 * CA-1.1, CA-1.2, CA-1.4, CA-8.1). Funciones puras: la Arquitecta después
 * ajusta duraciones, modalidades, etapas y dependencias.
 */

export type ItemParaGenerar = {
  id: string;
  ambienteId: string;
  ambiente: string;
  ambienteOrden: number;
  rubroId: string;
  rubro: string;
  rubroOrden: number;
  /** Etapa por defecto del rubro (003). */
  etapa: string;
  /** Decimales como texto, exactos ("12.500"). */
  cantidad: string;
  /** Unidades por jornada de 8 h; null o 0 = sin rendimiento. */
  rendimiento: string | null;
};

/** Encargo (003): partidas aceptadas, sin rubros ni ítems (plan S2). */
export type PartidaParaGenerar = { id: string; numero: number; titulo: string };

export type EtapaPropuesta = { clave: string; nombre: string; orden: number };

export type TareaPropuesta = {
  clave: string;
  titulo: string;
  rubroId: string | null;
  ambienteId: string | null;
  ambiente: string | null;
  /** Clave de su etapa. */
  etapa: string;
  orden: number;
  /** Horas con dos decimales; null = sin duración (se carga a mano). */
  horas: string | null;
  itemIds: string[];
  /** Encargos: la partida de la tarea (spec 007, CA-11.3). */
  partidaId?: string;
};

export type Propuesta = {
  etapas: EtapaPropuesta[];
  tareas: TareaPropuesta[];
  /** Fin a inicio, por clave de tarea. */
  dependencias: { predecesora: string; sucesora: string }[];
};

const ETAPA_ENCARGO = 'Trabajos';

/** CA-1.2: Σ(cantidad / rendimiento) × 8, o null si algún ítem no tiene rendimiento. */
export function horasDe(items: readonly ItemParaGenerar[]): string | null {
  let jornadas = 0;
  for (const i of items) {
    const r = i.rendimiento === null ? 0 : Number(i.rendimiento);
    if (!(r > 0)) return null;
    jornadas += Number(i.cantidad) / r;
  }
  return (Math.round(jornadas * 8 * 100) / 100).toFixed(2);
}

export function proponer(p: {
  items: readonly ItemParaGenerar[];
  partidas?: readonly PartidaParaGenerar[];
}): Propuesta {
  if (!p.items.length && p.partidas?.length)
    return {
      etapas: [{ clave: ETAPA_ENCARGO, nombre: ETAPA_ENCARGO, orden: 1 }],
      tareas: [...p.partidas]
        .sort((a, b) => a.numero - b.numero)
        .map((x, i) => ({
          clave: x.id,
          titulo: x.titulo,
          rubroId: null,
          ambienteId: null,
          ambiente: null,
          etapa: ETAPA_ENCARGO,
          orden: i + 1,
          horas: null,
          itemIds: [],
          partidaId: x.id,
        })),
      dependencias: [],
    };

  // Etapas por su rubro de menor orden.
  const ordenEtapa = new Map<string, number>();
  for (const i of p.items)
    ordenEtapa.set(
      i.etapa,
      Math.min(ordenEtapa.get(i.etapa) ?? Infinity, i.rubroOrden),
    );
  const etapas = [...ordenEtapa]
    .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    .map(([nombre], i) => ({ clave: nombre, nombre, orden: i + 1 }));
  const posEtapa = new Map(etapas.map((e) => [e.clave, e.orden]));

  // Una tarea por rubro y ambiente.
  const grupos = new Map<string, ItemParaGenerar[]>();
  for (const i of p.items) {
    const k = `${i.rubroId}|${i.ambienteId}`;
    grupos.set(k, [...(grupos.get(k) ?? []), i]);
  }
  const tareas = [...grupos]
    .map(([clave, items]) => ({ clave, items, i: items[0] }))
    .sort(
      (a, b) =>
        (posEtapa.get(a.i.etapa) ?? 0) - (posEtapa.get(b.i.etapa) ?? 0) ||
        a.i.rubroOrden - b.i.rubroOrden ||
        a.i.ambienteOrden - b.i.ambienteOrden,
    )
    .map(({ clave, items, i }, n) => ({
      clave,
      titulo: `${i.rubro} – ${i.ambiente}`,
      rubroId: i.rubroId,
      ambienteId: i.ambienteId,
      ambiente: i.ambiente,
      etapa: i.etapa,
      orden: n + 1,
      horas: horasDe(items),
      itemIds: items.map((x) => x.id),
    }));

  // Fin a inicio entre cada tarea y las de la etapa anterior.
  const dependencias: Propuesta['dependencias'] = [];
  for (let e = 1; e < etapas.length; e++) {
    const antes = tareas.filter((t) => t.etapa === etapas[e - 1].clave);
    for (const s of tareas.filter((t) => t.etapa === etapas[e].clave))
      for (const a of antes)
        dependencias.push({ predecesora: a.clave, sucesora: s.clave });
  }
  return { etapas, tareas, dependencias };
}
