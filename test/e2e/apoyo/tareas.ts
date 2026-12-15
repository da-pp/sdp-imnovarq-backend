// Apoyo de los e2e de la spec 007: obra con tareas enviadas y acciones del ciclo.
import type { Contexto } from './app-de-prueba.js';
import { apiCronograma } from './cronograma.js';
import { type Sesion, sesionComo } from './sesion.js';

const API = '/api/v1';
const TUS = { 'Tus-Resumable': '1.0.0' };
const b64 = (v: string) => Buffer.from(v).toString('base64');
const ruta = (location: string) => location.slice(location.indexOf('/api/v1/'));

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

  /** Empieza la subida tus de una foto de la tarea; devuelve la respuesta del POST. */
  function iniciarFoto(
    tareaId: string,
    s: Sesion,
    largo: number,
    meta: Record<string, string> = {},
  ) {
    const m = {
      entidad: 'tarea',
      entidadId: tareaId,
      nombre: 'avance.jpg',
      tipo: 'image/jpeg',
      fotoId: crypto.randomUUID(),
      ...meta,
    };
    return ctx
      .http()
      .post(`${API}/archivos/subidas`)
      .set(s.auth)
      .set(TUS)
      .set('Upload-Length', String(largo))
      .set(
        'Upload-Metadata',
        Object.entries(m)
          .map(([k, v]) => `${k} ${b64(v)}`)
          .join(','),
      );
  }

  const enviarTrozo = (
    location: string,
    s: Sesion,
    desde: number,
    trozo: Buffer,
  ) =>
    ctx
      .http()
      .patch(ruta(location))
      .set(s.auth)
      .set(TUS)
      .set('Upload-Offset', String(desde))
      .set('Content-Type', 'application/offset+octet-stream')
      .send(trozo);

  /** Sube una foto entera y devuelve su fotoId. */
  async function subirFoto(
    tareaId: string,
    s: Sesion,
    contenido: Buffer,
    meta: Record<string, string> = {},
  ) {
    const fotoId = meta.fotoId ?? crypto.randomUUID();
    const inicio = await iniciarFoto(tareaId, s, contenido.length, {
      ...meta,
      fotoId,
    });
    expect(inicio.status, inicio.text).toBe(201);
    const fin = await enviarTrozo(inicio.headers.location, s, 0, contenido);
    expect(fin.status, fin.text).toBe(204);
    return fotoId;
  }

  return {
    ...cron,
    iniciarFoto,
    enviarTrozo,
    subirFoto,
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
