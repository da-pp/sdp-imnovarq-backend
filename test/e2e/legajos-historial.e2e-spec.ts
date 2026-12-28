// Spec 010, T012 (parte historial): el historial del legajo usa las mismas
// cuentas que los candidatos de la 007 (CA-5.1), la calificación solo la ve la
// Arquitecta (CA-5.2) y la foto del legajo llega a la galería del cliente
// (CA-5.3).
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import { apiLegajos } from './apoyo/legajos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTareas } from './apoyo/tareas.js';

describe('Historial del legajo y foto en la galería (CA-5.1, CA-5.2, CA-5.3)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiTareas>;
  let leg: ReturnType<typeof apiLegajos>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiTareas(ctx, arq, adm);
    leg = apiLegajos(ctx);
  });
  afterAll(() => ctx?.cerrar());

  /** Tarea aprobada tras una ronda de correcciones; devuelve la obra y la foto publicada. */
  async function aprobadaConCorrecciones() {
    const o = await api.obraEnRevision();
    const c = await api.accion(o.tareaId, 'pedir-correcciones', arq, {
      comentario: 'Falta sellar las juntas',
    });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const segunda = await api.entregar(o.tareaId, o.contratista, 1);
    const r = await api.accion(o.tareaId, 'aprobar', arq, {
      publicar: segunda,
      calificacion: api.calificacion,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return { ...o, publicada: segunda[0] };
  }

  it('el legajo muestra obras, tareas realizadas, % de correcciones y atraso con los mismos números que /candidatos (CA-5.1, CA-5.2)', async () => {
    const o = await aprobadaConCorrecciones();
    const legajo = await leg.legajoDe(o.contratista.usuarioId);

    // Una tarea sin rubro de otra obra: todos los contratistas activos son candidatos.
    const otra = await api.obraConTres();
    const cands = await api.get(`/tareas/${otra.ids.a}/candidatos`);
    expect(cands.status, JSON.stringify(cands.body)).toBe(200);
    const cand = cands.body.find(
      (x: { id: string }) => x.id === o.contratista.usuarioId,
    );
    expect(cand).toMatchObject({
      pctCorrecciones: '100.00',
      calificacion: '4.0',
    });

    const deAdm = await leg.get(`/legajos/${legajo.id}`, adm);
    expect(deAdm.status, JSON.stringify(deAdm.body)).toBe(200);
    expect(deAdm.body.historial).toEqual({
      obras: 1,
      tareasRealizadas: 1,
      pctCorrecciones: cand.pctCorrecciones,
      diasAtraso: cand.diasAtraso,
    });
    expect(deAdm.body).not.toHaveProperty('calificacion');

    const deArq = await leg.get(`/legajos/${legajo.id}`, arq);
    expect(deArq.body.historial).toEqual(deAdm.body.historial);
    expect(deArq.body.calificacion).toBe(cand.calificacion);

    const propio = await leg.get('/mi-legajo', o.contratista);
    expect(propio.status, JSON.stringify(propio.body)).toBe(200);
    expect(propio.body.historial).toEqual(deAdm.body.historial);
    expect(propio.body).not.toHaveProperty('calificacion');
  });

  it('sin historia: ceros y sin % de correcciones; el diseñador no tiene historial', async () => {
    const c = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const d = await crearUsuario(ctx, {
      perfil: 'DISENADOR',
      legajo: 'completo',
    });
    const lc = await leg.get(`/legajos/${(await leg.legajoDe(c.id)).id}`, adm);
    expect(lc.body.historial).toEqual({
      obras: 0,
      tareasRealizadas: 0,
      pctCorrecciones: null,
      diasAtraso: 0,
    });
    const ld = await leg.get(`/legajos/${(await leg.legajoDe(d.id)).id}`, adm);
    expect(ld.status, JSON.stringify(ld.body)).toBe(200);
    expect(ld.body.historial).toBeNull();
  });

  it('la foto del legajo reemplaza las iniciales en la galería del cliente; la de un contratista ajeno a la obra da 404 (CA-5.3)', async () => {
    const o = await aprobadaConCorrecciones();
    const legajo = await leg.legajoDe(o.contratista.usuarioId);
    const fotoId = await leg.subirFoto(legajo.id, adm);
    const e = await leg.editar(legajo.id, { fotoId }, adm);
    expect(e.status, JSON.stringify(e.body)).toBe(200);

    const g = await api.get(`/obras/${o.obra.id}/galeria`, o.cliente);
    expect(g.status, JSON.stringify(g.body)).toBe(200);
    expect(g.body).toEqual([
      expect.objectContaining({
        id: o.publicada,
        contratista: {
          id: o.contratista.usuarioId,
          nombre: expect.any(String),
          apellido: expect.any(String),
          tieneFoto: true,
        },
      }),
    ]);
    const ruta = `/obras/${o.obra.id}/galeria/contratistas/${o.contratista.usuarioId}/foto`;
    const foto = await api.get(ruta, o.cliente);
    expect(foto.status, foto.text).toBe(200);
    expect(foto.headers['content-type']).toMatch(/^image\//);
    expect(foto.body.length).toBeGreaterThan(0);

    // Un contratista con foto pero sin fotos publicadas en esta obra: 404.
    const ajeno = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const la = await leg.legajoDe(ajeno.id);
    const otraFoto = await leg.subirFoto(la.id, adm);
    expect((await leg.editar(la.id, { fotoId: otraFoto }, adm)).status).toBe(
      200,
    );
    esProblema(
      await api.get(
        `/obras/${o.obra.id}/galeria/contratistas/${ajeno.id}/foto`,
        o.cliente,
      ),
      404,
      'NO_ENCONTRADO',
    );

    // Sin foto en el legajo: tieneFoto false y 404.
    await ctx.prisma.legajo.update({
      where: { id: legajo.id },
      data: { fotoArchivoId: null },
    });
    const sinFoto = await api.get(`/obras/${o.obra.id}/galeria`, o.cliente);
    expect(sinFoto.body[0].contratista.tieneFoto).toBe(false);
    esProblema(await api.get(ruta, o.cliente), 404, 'NO_ENCONTRADO');
  });
});
