// Apoyo de los e2e de la spec 006: obra con cronograma generado y lotes de cambios.
import { type Contexto, esperarA } from './app-de-prueba.js';
import { apiObras } from './obras.js';
import type { Sesion } from './sesion.js';

const API = '/api/v1';

/** Lunes 01/03/2027: semana sin feriados, lejos del reloj de los tests. */
export const LUNES = '2027-03-01';

export type Gantt = {
  obraId: string;
  version: number;
  inicioPrevisto: string;
  fin: string | null;
  armado: boolean;
  etapas: {
    id: string;
    nombre: string;
    orden: number;
    inicio: string | null;
    fin: string | null;
    manual: boolean;
  }[];
  tareas: {
    id: string;
    titulo: string;
    etapaId: string;
    orden: number;
    duracionHoras: string | null;
    modalidad: string;
    ruidosa: boolean;
    noAntesDe: string | null;
    inicio: string | null;
    fin: string | null;
    turnos: { fecha: string; turno: string; horas: number }[];
    desplazadaPor: string | null;
    critica: boolean;
    itemIds: string[];
    contratista: { id: string; nombre: string } | null;
  }[];
  dependencias: { predecesoraId: string; sucesoraId: string }[];
  rutaCritica: string[];
};

export function apiCronograma(ctx: Contexto, arq: Sesion, adm: Sesion) {
  const obras = apiObras(ctx, arq, adm);

  const ver = (obraId: string, s: Sesion = arq) =>
    ctx.http().get(`${API}/obras/${obraId}/cronograma`).set(s.auth);

  const cambiar = (obraId: string, cuerpo: object, s: Sesion = arq) =>
    ctx
      .http()
      .post(`${API}/obras/${obraId}/cronograma/cambios`)
      .set(s.auth)
      .send(cuerpo);

  /** Lote sobre la versión vigente; devuelve la respuesta. */
  async function lote(obraId: string, cambios: object[], extra: object = {}) {
    const v = (await ver(obraId)).body.version as number;
    return cambiar(obraId, { version: v, cambios, ...extra });
  }

  /** Como `lote`, exigiendo 200. */
  async function aplicar(obraId: string, cambios: object[]): Promise<Gantt> {
    const r = await lote(obraId, cambios);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as Gantt;
  }

  /** Obra creada por la seña, esperando a que el cronograma se genere. */
  async function obraConCronograma(
    ...args: Parameters<typeof obras.obraCreada>
  ) {
    const o = await obras.obraCreada(...args);
    await esperarA(() =>
      ctx.prisma.cronograma.findUnique({ where: { obraId: o.obra.id } }),
    );
    const g = (await ver(o.obra.id)).body as Gantt;
    return { ...o, gantt: g };
  }

  /**
   * Obra con tres tareas propias en una etapa (a → b, c suelta), de 8 h cada
   * una y desde el lunes 01/03/2027; borra la generada.
   */
  async function obraConTres() {
    const o = await obraConCronograma();
    const etapaId = o.gantt.etapas[0].id;
    const ids = {
      a: crypto.randomUUID(),
      b: crypto.randomUUID(),
      c: crypto.randomUUID(),
    };
    const g = await aplicar(o.obra.id, [
      ...o.gantt.tareas.map((t) => ({ tipo: 'eliminar', tareaId: t.id })),
      { tipo: 'inicioPrevisto', fecha: LUNES },
      ...Object.entries(ids).map(([k, id]) => ({
        tipo: 'crear',
        id,
        titulo: `Tarea ${k}`,
        etapaId,
        horas: '8',
      })),
      { tipo: 'dependencia', predecesoraId: ids.a, sucesoraId: ids.b },
    ]);
    const t = (id: string) =>
      g.tareas.find((x) => x.id === id) as Gantt['tareas'][number];
    return { ...o, etapaId, ids, gantt: g, t };
  }

  return {
    ...obras,
    ver,
    cambiar,
    lote,
    aplicar,
    obraConCronograma,
    obraConTres,
  };
}

export const tarea = (g: Gantt, id: string) =>
  g.tareas.find((x) => x.id === id) as Gantt['tareas'][number];
