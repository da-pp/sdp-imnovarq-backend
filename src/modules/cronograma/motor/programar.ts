import {
  type Calendario,
  type Dia,
  HORAS_TURNO,
  type Modalidad,
  ORDEN_TURNO,
  sumarDias,
  type Turno,
  turnosDeTarea,
} from './calendario.js';
import { rutaCritica } from './ruta-critica.js';

export type TareaEntrada = {
  id: string;
  /** null = sin duración: la tarea y sus sucesoras quedan sin fechas (CA-1.2). */
  horas: number | null;
  modalidad: Modalidad;
  ruidosa: boolean;
  /** Restricción manual al mover la barra. */
  noAntesDe?: Dia | null;
  /** Entrega de sus materiales (spec 009, CA-4.1): puede empezar ese día. */
  entrega?: Dia | null;
  contratistaId?: string | null;
};

export type Dependencia = { predecesoraId: string; sucesoraId: string };

/** Turno de un contratista en otra obra (de ocupaciones_tarea). */
export type OcupacionAjena = {
  obraId: string;
  tareaId: string;
  contratistaId: string;
  fecha: Dia;
  turno: Turno;
  /** Su tarea es de día completo: le ocupa el día entero (CA-5.2). */
  diaCompleto: boolean;
};

export type Entrada = {
  /** Primer día posible de la obra. */
  ancla: Dia;
  calendario: Calendario;
  tareas: readonly TareaEntrada[];
  dependencias: readonly Dependencia[];
  ocupacionAjena?: readonly OcupacionAjena[];
  /** Tope para buscar turnos; por defecto, 3 años. */
  horizonteDias?: number;
};

export type Asignacion = { fecha: Dia; turno: Turno; horas: number };

export type TareaProgramada = {
  id: string;
  inicio: Dia | null;
  fin: Dia | null;
  turnos: Asignacion[];
  /** Qué la empujó más allá del ancla. */
  desplazadaPor: 'DEPENDENCIA' | 'MATERIALES' | 'RESTRICCION' | null;
  /** Predecesora que fija su inicio (para la ruta crítica). */
  conductora: string | null;
};

export type Conflicto = {
  tareaId: string;
  contratistaId: string;
  fecha: Dia;
  turno: Turno;
  obraId: string;
  tareaAjenaId: string;
};

export type Resultado = {
  tareas: TareaProgramada[];
  fin: Dia | null;
  rutaCritica: string[];
  conflictos: Conflicto[];
};

export class ErrorMotor extends Error {
  constructor(
    readonly codigo: 'DEPENDENCIA_CIRCULAR' | 'TAREA_SIN_TURNOS',
    readonly tareas: string[],
  ) {
    super(`${codigo}: ${tareas.join(', ')}`);
  }
}

/** Clave ordenable de un turno: día y posición en el día. */
export const claveTurno = (a: { fecha: Dia; turno: Turno }) =>
  `${a.fecha}#${ORDEN_TURNO[a.turno]}`;

const max = (...d: (Dia | null | undefined)[]) =>
  d.reduce<Dia | null>((m, x) => (x && (!m || x > m) ? x : m), null);

/** Orden topológico estable (Kahn); con ciclo, ErrorMotor con sus tareas (CA-3.3). */
function ordenar(
  tareas: readonly TareaEntrada[],
  deps: readonly Dependencia[],
): string[] {
  const ids = tareas.map((t) => t.id);
  const grado = new Map(ids.map((id) => [id, 0]));
  const sucesoras = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const d of deps) {
    sucesoras.get(d.predecesoraId)?.push(d.sucesoraId);
    grado.set(d.sucesoraId, (grado.get(d.sucesoraId) ?? 0) + 1);
  }
  const listos = ids.filter((id) => grado.get(id) === 0);
  const orden: string[] = [];
  while (listos.length) {
    const id = listos.shift() as string;
    orden.push(id);
    for (const s of sucesoras.get(id) ?? []) {
      const g = (grado.get(s) ?? 0) - 1;
      grado.set(s, g);
      if (g === 0) listos.push(s);
    }
  }
  if (orden.length === ids.length) return orden;
  const resto = new Set(ids.filter((id) => !orden.includes(id)));
  // Solo las que están en un ciclo (vuelven a sí mismas), no las de abajo.
  const vuelve = (inicio: string) => {
    const pila = [...(sucesoras.get(inicio) ?? [])];
    const vistos = new Set<string>();
    while (pila.length) {
      const x = pila.pop() as string;
      if (x === inicio) return true;
      if (vistos.has(x) || !resto.has(x)) continue;
      vistos.add(x);
      pila.push(...(sucesoras.get(x) ?? []));
    }
    return false;
  };
  throw new ErrorMotor(
    'DEPENDENCIA_CIRCULAR',
    [...resto].filter((id) => vuelve(id)),
  );
}

/**
 * Programa la obra lo antes posible, por turnos (RF-1 a RF-5): cada tarea
 * toma los turnos de su modalidad desde max(ancla, restricción, entrega) y
 * después del último turno de sus predecesoras. Horas en centésimas enteras.
 * Informa los conflictos de contratista con otras obras; no los resuelve.
 */
export function programar(e: Entrada): Resultado {
  const porId = new Map(e.tareas.map((t) => [t.id, t]));
  const predecesoras = new Map<string, string[]>();
  for (const d of e.dependencias)
    predecesoras.set(d.sucesoraId, [
      ...(predecesoras.get(d.sucesoraId) ?? []),
      d.predecesoraId,
    ]);
  const horizonte = e.horizonteDias ?? 3 * 366;
  const hechas = new Map<string, TareaProgramada>();

  for (const id of ordenar(e.tareas, e.dependencias)) {
    const t = porId.get(id) as TareaEntrada;
    const preds = (predecesoras.get(id) ?? []).map(
      (p) => hechas.get(p) as TareaProgramada,
    );
    const sinFecha: TareaProgramada = {
      id,
      inicio: null,
      fin: null,
      turnos: [],
      desplazadaPor: null,
      conductora: null,
    };
    if (t.horas === null || preds.some((p) => !p.turnos.length)) {
      hechas.set(id, sinFecha);
      continue;
    }
    // La predecesora que termina último fija el primer turno posible.
    let conductora: TareaProgramada | null = null;
    for (const p of preds)
      if (
        !conductora ||
        claveTurno(p.turnos.at(-1) as Asignacion) >
          claveTurno(conductora.turnos.at(-1) as Asignacion)
      )
        conductora = p;
    const ultimaPred = conductora?.turnos.at(-1) ?? null;
    const base = max(e.ancla, t.noAntesDe, t.entrega) as Dia;
    const desde = max(base, ultimaPred?.fecha) as Dia;
    const desplazadaPor =
      ultimaPred && ultimaPred.fecha >= base
        ? 'DEPENDENCIA'
        : t.entrega && t.entrega === base && t.entrega > e.ancla
          ? 'MATERIALES'
          : t.noAntesDe && t.noAntesDe === base && t.noAntesDe > e.ancla
            ? 'RESTRICCION'
            : null;

    let resto = Math.round(t.horas * 100);
    const turnos: Asignacion[] = [];
    const limite = sumarDias(desde, horizonte);
    for (let d = desde; resto > 0; d = sumarDias(d, 1)) {
      if (d > limite) throw new ErrorMotor('TAREA_SIN_TURNOS', [id]);
      for (const turno of turnosDeTarea(
        d,
        e.calendario,
        t.modalidad,
        t.ruidosa,
      )) {
        if (resto <= 0) break;
        const a = { fecha: d, turno };
        if (ultimaPred && claveTurno(a) <= claveTurno(ultimaPred)) continue;
        const toma = Math.min(HORAS_TURNO[turno] * 100, resto);
        turnos.push({ ...a, horas: toma / 100 });
        resto -= toma;
      }
    }
    hechas.set(id, {
      id,
      inicio: turnos[0].fecha,
      fin: (turnos.at(-1) as Asignacion).fecha,
      turnos,
      desplazadaPor,
      conductora:
        desplazadaPor === 'DEPENDENCIA' ? (conductora?.id ?? null) : null,
    });
  }

  const tareas = e.tareas.map((t) => hechas.get(t.id) as TareaProgramada);
  return {
    tareas,
    fin: max(...tareas.map((t) => t.fin)),
    rutaCritica: rutaCritica(tareas),
    conflictos: conflictos(e, tareas),
  };
}

/**
 * CA-5.1 a CA-5.3: como máximo dos obras por día, una por turno; un día
 * completo (propio o ajeno) no deja otra obra ese día; el sábado, una sola.
 */
function conflictos(e: Entrada, tareas: TareaProgramada[]): Conflicto[] {
  const ajenas = new Map<string, OcupacionAjena[]>();
  for (const o of e.ocupacionAjena ?? []) {
    const k = `${o.contratistaId}|${o.fecha}`;
    ajenas.set(k, [...(ajenas.get(k) ?? []), o]);
  }
  const lista: Conflicto[] = [];
  for (const p of tareas) {
    const t = e.tareas.find((x) => x.id === p.id) as TareaEntrada;
    const c = t.contratistaId;
    if (!c) continue;
    const porDia = new Map<Dia, Set<Turno>>();
    for (const a of p.turnos)
      porDia.set(a.fecha, (porDia.get(a.fecha) ?? new Set()).add(a.turno));
    for (const [fecha, propios] of porDia)
      for (const o of ajenas.get(`${c}|${fecha}`) ?? [])
        if (
          t.modalidad === 'DIA_COMPLETO' ||
          o.diaCompleto ||
          propios.has(o.turno)
        )
          lista.push({
            tareaId: p.id,
            contratistaId: c,
            fecha,
            turno: o.turno,
            obraId: o.obraId,
            tareaAjenaId: o.tareaId,
          });
  }
  return lista;
}
