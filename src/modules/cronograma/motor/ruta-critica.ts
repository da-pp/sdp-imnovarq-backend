import type { TareaProgramada } from './programar.js';

const ultimo = (t: TareaProgramada) => {
  const a = t.turnos.at(-1);
  return a ? `${a.fecha}#${a.turno === 'T' ? 1 : 0}` : null;
};

/**
 * CA-6.3: ruta conductora. Desde las tareas que terminan al final de la obra,
 * hacia atrás por la predecesora que fijó el inicio de cada una. Una tarea
 * movida a mano (o por materiales) corta la cadena: sus predecesoras tienen
 * holgura.
 */
export function rutaCritica(tareas: readonly TareaProgramada[]): string[] {
  const porId = new Map(tareas.map((t) => [t.id, t]));
  const fin = tareas.reduce<string | null>((m, t) => {
    const u = ultimo(t);
    return u && (!m || u > m) ? u : m;
  }, null);
  if (!fin) return [];
  const critica = new Set<string>();
  const pila = tareas.filter((t) => ultimo(t) === fin);
  while (pila.length) {
    const t = pila.pop() as TareaProgramada;
    if (critica.has(t.id)) continue;
    critica.add(t.id);
    const c = t.conductora ? porId.get(t.conductora) : undefined;
    if (c) pila.push(c);
  }
  return tareas.filter((t) => critica.has(t.id)).map((t) => t.id);
}
