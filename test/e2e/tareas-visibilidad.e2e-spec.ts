// Spec 007, T015: visibilidad por perfil (RF-1 CA-1.3, RF-6 CA-6.3 y 6.6, RF-10).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTareas } from './apoyo/tareas.js';

/** Claves que el cliente, el contacto y el Diseñador nunca reciben (RF-10). */
const PROHIBIDAS = new Set([
  'monto',
  'montoContratista',
  'tareaId',
  'tareas',
  'latitud',
  'longitud',
  'ubicacion',
  'correcciones',
  'calificacion',
  'pctCorrecciones',
]);

/** Recorre todo el JSON y devuelve las rutas de las claves prohibidas. */
function prohibidas(v: unknown, ruta = '$'): string[] {
  if (Array.isArray(v))
    return v.flatMap((x, i) => prohibidas(x, `${ruta}[${i}]`));
  if (v && typeof v === 'object')
    return Object.entries(v).flatMap(([k, x]) => [
      ...(PROHIBIDAS.has(k) ? [`${ruta}.${k}`] : []),
      ...prohibidas(x, `${ruta}.${k}`),
    ]);
  return [];
}

describe('Visibilidad de tareas y evidencias (RF-10)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let sis: Sesion;
  let otro: Sesion;
  let contacto: Sesion;
  let dis: Sesion;
  let api: ReturnType<typeof apiTareas>;
  let o: Awaited<ReturnType<ReturnType<typeof apiTareas>['obraEnRevision']>>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    sis = await sesionComo(ctx, 'SISTEMA');
    otro = await sesionComo(ctx, 'CONTRATISTA');
    api = apiTareas(ctx, arq, adm);

    // Tarea aprobada con una de sus dos fotos publicada, con ubicación.
    o = await api.obraEnRevision();
    await ctx.prisma.fotoTarea.updateMany({
      where: { tareaId: o.tareaId },
      data: { latitud: '-34.6037', longitud: '-58.3816' },
    });
    const r = await api.accion(o.tareaId, 'aprobar', arq, {
      publicar: [o.fotoIds[0]],
      calificacion: api.calificacion,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);

    const obra = await ctx.prisma.obra.findUniqueOrThrow({
      where: { id: o.obra.id },
    });
    const c = await crearUsuario(ctx, { perfil: 'CONTACTO' });
    await ctx.prisma.contactoAdicional.create({
      data: {
        usuarioId: c.id,
        clienteId: obra.clienteId,
        relacion: 'Pareja',
        permiso: 'SOLO_LECTURA',
      },
    });
    contacto = await iniciarSesion(ctx, c.email);
    const d = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: { disenadorId: d.id, tieneDiseno: true },
    });
    dis = await iniciarSesion(ctx, d.email);
  });
  afterAll(() => ctx?.cerrar());

  it('cada perfil contra cada endpoint de la tarea (403 sin permiso, 404 fuera de alcance)', async () => {
    const { tareaId, fotoIds, contratista, cliente } = o;
    const casos: [string, Sesion, number][] = [
      // GET /tareas/:id
      [`/tareas/${tareaId}`, arq, 200],
      [`/tareas/${tareaId}`, contratista, 200],
      [`/tareas/${tareaId}`, adm, 200],
      [`/tareas/${tareaId}`, otro, 404],
      [`/tareas/${tareaId}`, cliente, 403],
      [`/tareas/${tareaId}`, contacto, 403],
      [`/tareas/${tareaId}`, dis, 403],
      [`/tareas/${tareaId}`, sis, 403],
      // Fotos de la tarea: Administración no las ve (CA-6.6).
      [`/tareas/${tareaId}/fotos`, arq, 200],
      [`/tareas/${tareaId}/fotos`, contratista, 200],
      [`/tareas/${tareaId}/fotos`, adm, 403],
      [`/tareas/${tareaId}/fotos`, otro, 404],
      [`/tareas/${tareaId}/fotos/${fotoIds[1]}`, arq, 200],
      [`/tareas/${tareaId}/fotos/${fotoIds[1]}`, adm, 403],
      // Candidatos con métricas: solo la Arquitecta (CA-6.3).
      [`/tareas/${tareaId}/candidatos`, arq, 200],
      [`/tareas/${tareaId}/candidatos`, adm, 403],
      [`/tareas/${tareaId}/candidatos`, contratista, 403],
      // Galería: Arquitecta, cliente, contacto y Diseñador (CA-10.3).
      [`/obras/${o.obra.id}/galeria`, arq, 200],
      [`/obras/${o.obra.id}/galeria`, cliente, 200],
      [`/obras/${o.obra.id}/galeria`, contacto, 200],
      [`/obras/${o.obra.id}/galeria`, dis, 200],
      [`/obras/${o.obra.id}/galeria`, adm, 403],
      [`/obras/${o.obra.id}/galeria`, contratista, 403],
      [`/obras/${o.obra.id}/galeria`, sis, 403],
      [`/obras/${o.obra.id}/galeria/etapas`, cliente, 200],
      [`/obras/${o.obra.id}/galeria/etapas`, dis, 200],
      [`/obras/${o.obra.id}/galeria/etapas`, adm, 403],
      [`/obras/${o.obra.id}/galeria/etapas`, contratista, 403],
      // Mis tareas: solo contratistas.
      ['/mis-tareas', contratista, 200],
      ['/mis-tareas', cliente, 403],
      // La Arquitecta puede leer, pero son las suyas: lista vacía (abajo).
      ['/mis-tareas', arq, 200],
    ];
    const nombre = new Map<Sesion, string>([
      [arq, 'Arq'],
      [adm, 'Adm'],
      [sis, 'Sis'],
      [otro, 'otro Cont'],
      [contratista, 'Cont'],
      [cliente, 'Cli'],
      [contacto, 'Contacto'],
      [dis, 'Dis'],
    ]);
    const fallos: string[] = [];
    for (const [ruta, s, esperado] of casos) {
      const r = await api.get(ruta, s);
      if (r.status !== esperado)
        fallos.push(
          `${nombre.get(s)} GET ${ruta}: ${r.status} (esperado ${esperado})`,
        );
    }
    expect(fallos).toEqual([]);
    expect((await api.get('/mis-tareas', arq)).body).toEqual([]);
  });

  it('cliente, contacto y Diseñador: ni montos, ni tareas, ni correcciones, ni ubicación en ningún JSON (CA-1.3, CA-6.6)', async () => {
    const id = o.obra.id;
    for (const [quien, s] of [
      ['Cli', o.cliente],
      ['Contacto', contacto],
      ['Dis', dis],
    ] as const) {
      for (const ruta of [
        `/obras/${id}`,
        `/obras/${id}/galeria`,
        `/obras/${id}/cronograma/linea-de-tiempo`,
        '/obras',
      ]) {
        const r = await api.get(ruta, s);
        if (r.status !== 200) continue; // Lo que no ve, no lo filtra.
        expect(prohibidas(r.body), `${quien} ${ruta}`).toEqual([]);
        expect(JSON.stringify(r.body)).not.toMatch(/-34\.6037|-58\.3816/);
      }
    }
  });

  it('galería igual para cliente, contacto y Diseñador: solo la publicada, el contratista con nombre, apellido y foto (CA-10.2, CA-10.3)', async () => {
    const id = o.obra.id;
    const vistas = await Promise.all(
      [o.cliente, contacto, dis].map((s) => api.get(`/obras/${id}/galeria`, s)),
    );
    expect(vistas[0].body).toEqual([
      expect.objectContaining({
        id: o.fotoIds[0],
        contratista: {
          id: o.contratista.usuarioId,
          nombre: expect.any(String),
          apellido: expect.any(String),
          // El fixture del contratista trae foto en el legajo (010 CA-5.3, H24).
          tieneFoto: true,
        },
      }),
    ]);
    expect(vistas[1].body).toEqual(vistas[0].body);
    expect(vistas[2].body).toEqual(vistas[0].body);
  });

  it('solo la Arquitecta ve ubicación y calificación; Administración ve la tarea sin fotos ni calificación (CA-6.3, CA-6.6)', async () => {
    const { tareaId, contratista } = o;
    const deArq = await api.get(`/tareas/${tareaId}/fotos`, arq);
    expect(JSON.stringify(deArq.body)).toMatch(/-34\.6037/);
    const delCont = await api.get(`/tareas/${tareaId}/fotos`, contratista);
    expect(
      prohibidas(delCont.body).filter((p) => /ubicacion|latitud/.test(p)),
    ).toEqual([]);
    expect(JSON.stringify(delCont.body)).not.toMatch(/-34\.6037/);

    const deAdm = await api.get(`/tareas/${tareaId}`, adm);
    expect(JSON.stringify(deAdm.body)).not.toMatch(
      /calificacion|fotos|ubicacion|calidad/i,
    );
    const deCont = await api.get(`/tareas/${tareaId}`, contratista);
    expect(JSON.stringify(deCont.body)).not.toMatch(
      /calificacion|calidad|pctCorrecciones/i,
    );

    const cand = await api.get(`/tareas/${tareaId}/candidatos`, arq);
    expect(cand.status, JSON.stringify(cand.body)).toBe(200);
    expect(JSON.stringify(cand.body)).toMatch(/calidad|promedio|calificacion/i);
  });

  it('GET /obras/{id}/tareas: la Arquitecta ve todas con ronda y monto; Administración solo aprobadas o pagadas, sin calificación; el resto 403 (plan §6)', async () => {
    const ruta = `/obras/${o.obra.id}/tareas`;
    const deArq = await api.get(ruta, arq);
    expect(deArq.status, JSON.stringify(deArq.body)).toBe(200);
    const t = deArq.body.find((x: { id: string }) => x.id === o.tareaId);
    expect(t).toMatchObject({
      estado: 'APROBADA',
      ronda: 1,
      contratista: { id: o.contratista.usuarioId },
    });
    expect(t.monto).toMatch(/^\d+\.\d{2}$/);
    expect(t.aprobadaEn).not.toBeNull();

    const filtrada = await api.get(`${ruta}?estado=PLANIFICADA`, arq);
    expect(filtrada.status).toBe(200);
    expect(
      filtrada.body.every(
        (x: { estado: string }) => x.estado === 'PLANIFICADA',
      ),
    ).toBe(true);

    const deAdm = await api.get(ruta, adm);
    expect(deAdm.status).toBe(200);
    expect(deAdm.body.map((x: { estado: string }) => x.estado)).toEqual([
      'APROBADA',
    ]);
    expect(JSON.stringify(deAdm.body)).not.toMatch(
      /calificacion|fotos|ubicacion/i,
    );

    for (const s of [o.contratista, o.cliente, dis, contacto])
      expect((await api.get(ruta, s)).status).toBe(403);
    expect(
      (await api.get(`/obras/${crypto.randomUUID()}/tareas`, arq)).status,
    ).toBe(404);
  });

  it('galería: más recientes primero por fecha de toma, desempate por id, y paginada con limite y antesDe (CA-10.1)', async () => {
    const [vieja, nueva] = o.fotoIds;
    const antes = await ctx.prisma.fotoTarea.findMany({
      where: { id: { in: o.fotoIds } },
    });
    const ruta = `/obras/${o.obra.id}/galeria`;
    const ids = async (q = '') => {
      const r = await api.get(`${ruta}${q}`, o.cliente);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body.map((x: { id: string }) => x.id);
    };
    try {
      await ctx.prisma.fotoTarea.update({
        where: { id: vieja },
        data: { publicada: true, tomadaEn: new Date('2026-03-01T10:00:00Z') },
      });
      await ctx.prisma.fotoTarea.update({
        where: { id: nueva },
        data: { publicada: true, tomadaEn: new Date('2026-03-02T10:00:00Z') },
      });
      expect(await ids()).toEqual([nueva, vieja]);
      expect(await ids('?limite=1')).toEqual([nueva]);
      expect(await ids(`?limite=1&antesDe=${nueva}`)).toEqual([vieja]);
      expect(await ids(`?limite=1&antesDe=${vieja}`)).toEqual([]);

      // Etapas con fotos publicadas, para el filtro de la web; el filtro se
      // aplica en el backend y pagina igual (CA-10.1, T047).
      const { etapa } = await ctx.prisma.tarea.findFirstOrThrow({
        where: { fotos: { some: { id: vieja } } },
        select: { etapa: { select: { id: true, nombre: true } } },
      });
      const etapas = await api.get(`${ruta}/etapas`, o.cliente);
      expect(etapas.status, JSON.stringify(etapas.body)).toBe(200);
      expect(etapas.body).toEqual([etapa]);
      expect(
        await ids(`?etapaId=${etapa.id}&limite=1&antesDe=${nueva}`),
      ).toEqual([vieja]);
      expect(await ids(`?etapaId=${crypto.randomUUID()}`)).toEqual([]);

      // Misma fecha: desempata el id, de forma estable entre páginas.
      const misma = new Date('2026-03-03T10:00:00Z');
      await ctx.prisma.fotoTarea.updateMany({
        where: { id: { in: o.fotoIds } },
        data: { tomadaEn: misma },
      });
      const orden = [...o.fotoIds].sort();
      expect(await ids()).toEqual(orden);
      expect(await ids(`?limite=1&antesDe=${orden[0]}`)).toEqual([orden[1]]);
      expect((await api.get(`${ruta}?limite=0`, o.cliente)).status).toBe(400);
    } finally {
      for (const f of antes)
        await ctx.prisma.fotoTarea.update({
          where: { id: f.id },
          data: { publicada: f.publicada, tomadaEn: f.tomadaEn },
        });
    }
  });

  it('galería con dos etapas: el filtro deja solo las fotos de la elegida y las etapas salen en su orden (CA-10.1)', async () => {
    const [primera, segunda] = o.fotoIds;
    const antes = await ctx.prisma.fotoTarea.findMany({
      where: { id: { in: o.fotoIds } },
    });
    const tarea = await ctx.prisma.tarea.findUniqueOrThrow({
      where: { id: o.tareaId },
      select: { etapa: { select: { id: true, nombre: true, orden: true } } },
    });
    // Otra etapa, antes en el orden de la obra, con una tarea propia.
    const otra = await ctx.prisma.etapa.create({
      data: {
        obraId: o.obra.id,
        nombre: 'Demolición',
        orden: tarea.etapa.orden - 1,
      },
    });
    const suya = await ctx.prisma.tarea.create({
      data: {
        obraId: o.obra.id,
        titulo: 'Demoler tabique',
        etapaId: otra.id,
        orden: 99,
      },
    });
    const ruta = `/obras/${o.obra.id}/galeria`;
    const ids = async (q = '') => {
      const r = await api.get(`${ruta}${q}`, o.cliente);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body.map((x: { id: string }) => x.id);
    };
    try {
      await ctx.prisma.fotoTarea.updateMany({
        where: { id: { in: o.fotoIds } },
        data: { publicada: true },
      });
      await ctx.prisma.fotoTarea.update({
        where: { id: segunda },
        data: { tareaId: suya.id },
      });
      const etapas = await api.get(`${ruta}/etapas`, o.cliente);
      expect(etapas.status, JSON.stringify(etapas.body)).toBe(200);
      expect(etapas.body).toEqual([
        { id: otra.id, nombre: 'Demolición' },
        { id: tarea.etapa.id, nombre: tarea.etapa.nombre },
      ]);
      expect(await ids(`?etapaId=${otra.id}`)).toEqual([segunda]);
      expect(await ids(`?etapaId=${tarea.etapa.id}`)).toEqual([primera]);
      expect((await ids()).sort()).toEqual([primera, segunda].sort());
    } finally {
      for (const f of antes)
        await ctx.prisma.fotoTarea.update({
          where: { id: f.id },
          data: { publicada: f.publicada, tareaId: f.tareaId },
        });
      await ctx.prisma.tarea.delete({ where: { id: suya.id } });
      await ctx.prisma.etapa.delete({ where: { id: otra.id } });
    }
  });
});
