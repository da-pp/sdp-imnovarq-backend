// Apoyo de los e2e de la spec 007: obra con tareas enviadas y acciones del ciclo.
import sharp from 'sharp';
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

  /**
   * Obra generada con su tarea y un contratista previsto (sin enviar). El
   * contratista suma el rubro de la tarea a sus gremios (010 CA-1.3).
   */
  async function obraConPrevisto() {
    const o = await cron.obraConCronograma();
    const contratista = await sesionComo(ctx, 'CONTRATISTA');
    const tareaId = o.gantt.tareas[0].id;
    await sumarGremio(contratista.usuarioId, tareaId);
    await cron.aplicar(o.obra.id, [
      { tipo: 'contratista', tareaId, contratistaId: contratista.usuarioId },
    ]);
    return { ...o, contratista, tareaId, itemId: o.gantt.tareas[0].itemIds[0] };
  }

  /** Suma el rubro de la tarea (si tiene) a los gremios del contratista (010 CA-1.3). */
  async function sumarGremio(usuarioId: string, tareaId: string) {
    const { rubroId } = await ctx.prisma.tarea.findUniqueOrThrow({
      where: { id: tareaId },
    });
    const legajo = await ctx.prisma.legajo.findUnique({ where: { usuarioId } });
    if (rubroId && legajo)
      await ctx.prisma.legajoGremio.createMany({
        data: [{ legajoId: legajo.id, rubroId }],
        skipDuplicates: true,
      });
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

  /** Foto JPEG chica, válida para sharp. */
  const jpeg = () =>
    sharp({
      create: { width: 8, height: 8, channels: 3, background: '#808080' },
    })
      .jpeg()
      .toBuffer();

  /** Aceptada, con la obra en curso e iniciada. */
  async function obraEnCurso() {
    const o = await obraAceptada();
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: { estado: 'EN_CURSO' },
    });
    const r = await accion(o.tareaId, 'iniciar', o.contratista);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return o;
  }

  /** Entrega una ronda con `n` fotos nuevas; devuelve sus ids. */
  async function entregar(
    tareaId: string,
    s: Sesion,
    n = 2,
    comentario = 'Terminado',
  ) {
    const fotoIds: string[] = [];
    for (let i = 0; i < n; i++)
      fotoIds.push(await subirFoto(tareaId, s, await jpeg()));
    const r = await accion(tareaId, 'entregas', s, {
      id: crypto.randomUUID(),
      comentario,
      fotoIds,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return fotoIds;
  }

  /** En revisión con una ronda de dos fotos. */
  async function obraEnRevision() {
    const o = await obraEnCurso();
    const fotoIds = await entregar(o.tareaId, o.contratista);
    return { ...o, fotoIds };
  }

  const calificacion = { calidad: 5, puntualidad: 4, limpieza: 3 };

  return {
    ...cron,
    jpeg,
    obraEnCurso,
    entregar,
    obraEnRevision,
    calificacion,
    iniciarFoto,
    enviarTrozo,
    subirFoto,
    post,
    get,
    enviar,
    version,
    accion,
    sumarGremio,
    obraConPrevisto,
    obraAsignada,
    obraAceptada,
  };
}
