// Apoyo de los e2e de la spec 007: obra con tareas enviadas y acciones del ciclo.
import type { Contexto } from './app-de-prueba.js';
import { apiCronograma } from './cronograma.js';
import { type Sesion, sesionComo } from './sesion.js';

const API = '/api/v1';

export function apiTareas(ctx: Contexto, arq: Sesion, adm: Sesion) {
  const cron = apiCronograma(ctx, arq, adm);

  const post = (ruta: string, cuerpo: object, s: Sesion = arq) =>
    ctx.http().post(`${API}${ruta}`).set(s.auth).send(cuerpo);
  const get = (ruta: string, s: Sesion = arq) =>
    ctx.http().get(`${API}${ruta}`).set(s.auth);

  const enviar = (obraId: string, cuerpo: object = {}, s: Sesion = arq) =>
    post(`/obras/${obraId}/tareas/enviar`, cuerpo, s);

  const version = async (tareaId: string) =>
    (await ctx.prisma.tarea.findUniqueOrThrow({ where: { id: tareaId } }))
      .version;

  /** Acción con la versión vigente de la tarea. */
  async function accion(
    tareaId: string,
    que: string,
    s: Sesion,
    extra: object = {},
  ) {
    return post(
      `/tareas/${tareaId}/${que}`,
      { version: await version(tareaId), ...extra },
      s,
    );
  }

  /** Obra generada con su tarea y un contratista previsto (sin enviar). */
  async function obraConPrevisto() {
    const o = await cron.obraConCronograma();
    const contratista = await sesionComo(ctx, 'CONTRATISTA');
    const tareaId = o.gantt.tareas[0].id;
    await cron.aplicar(o.obra.id, [
      { tipo: 'contratista', tareaId, contratistaId: contratista.usuarioId },
    ]);
    return { ...o, contratista, tareaId, itemId: o.gantt.tareas[0].itemIds[0] };
  }

  /** Como `obraConPrevisto`, con la asignación enviada (Asignada). */
  async function obraAsignada() {
    const o = await obraConPrevisto();
    const r = await enviar(o.obra.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.enviadas).toHaveLength(1);
    return o;
  }

  /** Aceptada por el contratista, sin materiales. */
  async function obraAceptada() {
    const o = await obraAsignada();
    const r = await accion(o.tareaId, 'aceptar', o.contratista, {
      sinMateriales: true,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return o;
  }

  return {
    ...cron,
    post,
    get,
    enviar,
    version,
    accion,
    obraConPrevisto,
    obraAsignada,
    obraAceptada,
  };
}
