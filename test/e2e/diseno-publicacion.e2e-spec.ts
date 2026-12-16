// Spec 008, T006: el Diseñador arma y publica versiones (RF-1).
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiDiseno, dwg, jpegConExif, pdf, png } from './apoyo/diseno.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Publicación de versiones (RF-1)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiDiseno>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    const adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiDiseno(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  it('el Diseñador abre un borrador por ambiente del checklist; solo uno en curso (CA-1.1)', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const fuera = await api.crear(o.obra.id, 'Quincho', o.dis);
    esProblema(fuera, 400, 'VALIDACION');
    esProblema(await api.crear(o.obra.id, 'Cocina', arq), 403, 'SIN_PERMISO');

    const id = crypto.randomUUID();
    const c = await api.crear(o.obra.id, 'Cocina', o.dis, { id });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(c.body).toMatchObject({
      id,
      ambiente: 'Cocina',
      estado: 'BORRADOR',
      numero: null,
      archivos: [],
    });
    // Reintento del mismo pedido: la misma versión (Const. VI).
    const otra = await api.crear(o.obra.id, 'Cocina', o.dis, { id });
    expect(otra.status).toBe(201);
    expect(otra.body.id).toBe(id);
    esProblema(
      await api.crear(o.obra.id, 'Cocina', o.dis),
      409,
      'VERSION_EN_CURSO',
    );
  });

  it('sube imágenes, PDF y modelos con su tipo; la imagen queda derecha y sin EXIF (CA-1.1, CA-1.4)', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const { body } = await api.crear(o.obra.id, 'Cocina', o.dis);
    const vid = body.id as string;
    const foto = await api.subirAVersion(vid, o.dis, await jpegConExif(), {
      nombre: 'render.jpg',
      tipo: 'image/jpeg',
    });
    const plano = await api.subirAVersion(vid, o.dis, pdf(3), {
      nombre: 'planos.pdf',
      tipo: 'application/pdf',
    });
    const modelo = await api.subirAVersion(vid, o.dis, dwg(), {
      nombre: 'cocina.dwg',
      tipo: 'image/vnd.dwg',
    });

    const d = await api.get(`/diseno/versiones/${vid}`, o.dis);
    expect(d.status).toBe(200);
    expect(d.body.archivos).toEqual([
      expect.objectContaining({
        id: foto,
        tipo: 'IMAGEN',
        enVisor: true,
        paginas: null,
      }),
      expect.objectContaining({
        id: plano,
        tipo: 'PDF',
        enVisor: true,
        paginas: 3,
      }),
      expect.objectContaining({ id: modelo, tipo: 'MODELO', enVisor: false }),
    ]);

    const img = await api
      .get(`/diseno/versiones/${vid}/archivos/${foto}`, o.dis)
      .buffer(true);
    expect(img.status).toBe(200);
    expect(img.headers['content-disposition']).toBe('inline');
    const meta = await sharp(img.body as Buffer).metadata();
    // 40×20 con orientación 6: enderezada queda 20×40, sin EXIF.
    expect([meta.width, meta.height]).toEqual([20, 40]);
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();

    const m = await api
      .get(`/diseno/versiones/${vid}/archivos/${modelo}`, o.dis)
      .buffer(true);
    expect(m.status).toBe(200);
    expect(m.headers['content-disposition']).toMatch(
      /^attachment; filename="cocina\.dwg"/,
    );
    expect((m.body as Buffer).subarray(0, 6).toString('latin1')).toBe('AC1032');
    // Una miniatura solo para la imagen.
    await esperarA(async () =>
      (await ctx.prisma.archivo.findUniqueOrThrow({ where: { id: foto } }))
        .miniaturaKey
        ? true
        : null,
    );
    expect(
      (await ctx.prisma.archivo.findUniqueOrThrow({ where: { id: modelo } }))
        .miniaturaKey,
    ).toBeNull();
  });

  it('límites por tipo y por versión, y el contenido tiene que coincidir (CA-1.1b)', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const vid = (await api.crear(o.obra.id, 'Cocina', o.dis)).body.id as string;
    const MB = 1024 * 1024;
    const imagenGrande = await api.iniciar(
      'diseno-version',
      vid,
      o.dis,
      26 * MB,
      {
        nombre: 'enorme.png',
        tipo: 'image/png',
      },
    );
    expect(imagenGrande.status).toBe(413);
    const modeloGrande = await api.iniciar(
      'diseno-version',
      vid,
      o.dis,
      201 * MB,
      {
        nombre: 'casa.skp',
        tipo: 'application/vnd.sketchup.skp',
      },
    );
    expect(modeloGrande.status).toBe(413);
    const modeloPermitido = await api.iniciar(
      'diseno-version',
      vid,
      o.dis,
      150 * MB,
      {
        nombre: 'casa.skp',
        tipo: 'application/vnd.sketchup.skp',
      },
    );
    expect(modeloPermitido.status).toBe(201);
    const gif = await api.iniciar('diseno-version', vid, o.dis, 100, {
      nombre: 'a.gif',
      tipo: 'image/gif',
    });
    expect(gif.status).toBe(415);
    const disfrazado = await api.subir('diseno-version', vid, o.dis, pdf(1), {
      nombre: 'falso.png',
      tipo: 'image/png',
    });
    expect(disfrazado.status).toBe(415);
    // El cliente y la Arquitecta no suben a una versión.
    const cliente = await api.iniciar('diseno-version', vid, o.cliente, 100, {
      nombre: 'a.png',
      tipo: 'image/png',
    });
    expect(cliente.status).toBe(403);

    // 30 archivos por versión.
    const ids = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        ctx.prisma.archivo.create({
          data: {
            entidad: 'diseno-version',
            entidadId: vid,
            storageKey: `memoria/limite-${vid}-${i}`,
            nombre: `p${i}.png`,
            mime: 'image/png',
            bytes: 10,
            subidoPorId: o.dis.usuarioId,
          },
        }),
      ),
    );
    await ctx.prisma.archivoVersionDiseno.createMany({
      data: ids.map((a, i) => ({
        versionId: vid,
        archivoId: a.id,
        tipo: 'IMAGEN' as const,
        orden: i + 1,
      })),
    });
    const de31 = await api.iniciar('diseno-version', vid, o.dis, 100, {
      nombre: 'a.png',
      tipo: 'image/png',
    });
    expect(de31.status).toBe(400);
  });

  it('la v1 espera a la Arquitecta y el cliente no la ve; desde la v2 va directo (CA-1.3)', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const vacia = (await api.crear(o.obra.id, 'Cocina', o.dis)).body
      .id as string;
    esProblema(
      await api.accion(vacia, 'publicar', o.dis),
      422,
      'VERSION_SIN_ARCHIVOS',
    );
    await api.subirAVersion(vacia, o.dis);
    const v1 = await api.accion(vacia, 'publicar', o.dis);
    expect(v1.body).toMatchObject({ estado: 'POR_LIBERAR', numero: 1 });
    await esperarA(async () =>
      ctx.dobles.notificador.de(arq.email, 'DISENO_POR_LIBERAR').length
        ? true
        : null,
    );
    // El cliente: ni el ambiente ni la versión.
    const r = await api.get(`/obras/${o.obra.id}/diseno`, o.cliente);
    expect(r.status).toBe(200);
    expect(r.body.ambientes).toEqual([]);
    esProblema(
      await api.get(`/diseno/versiones/${vacia}`, o.cliente),
      404,
      'NO_ENCONTRADO',
    );

    expect((await api.accion(vacia, 'liberar', arq)).status).toBe(200);
    await esperarA(async () =>
      ctx.dobles.notificador.de(o.usuario.email, 'DISENO_PUBLICADO').length
        ? true
        : null,
    );
    const v2 = await api.siguiente(o, 'Cocina');
    expect(v2.respuesta.body).toMatchObject({ estado: 'PUBLICADA', numero: 2 });
    expect(
      (
        await ctx.prisma.versionDiseno.findUniqueOrThrow({
          where: { id: vacia },
        })
      ).estado,
    ).toBe('REEMPLAZADA');
    await esperarA(async () =>
      ctx.dobles.notificador.de(o.usuario.email, 'DISENO_PUBLICADO').length ===
      2
        ? true
        : null,
    );
    const lista = await api.get(
      `/obras/${o.obra.id}/diseno/versiones`,
      o.cliente,
    );
    expect(lista.body.map((v: { numero: number }) => v.numero)).toEqual([1, 2]);
    const resumen = await api.get(`/obras/${o.obra.id}/diseno`, o.cliente);
    expect(resumen.body.ambientes).toEqual([
      expect.objectContaining({
        nombre: 'Cocina',
        vigente: expect.objectContaining({ numero: 2 }),
      }),
    ]);
  });

  it('el borrador se edita con su versión, se le quitan archivos y se descarta si nunca se publicó', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const vid = (await api.crear(o.obra.id, 'Cocina', o.dis)).body.id as string;
    const archivo = await api.subirAVersion(vid, o.dis);
    const e = await ctx
      .http()
      .patch(`/api/v1/diseno/versiones/${vid}`)
      .set(o.dis.auth)
      .send({ version: 0, titulo: 'Isla con desayunador' });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    expect(e.body.titulo).toBe('Isla con desayunador');
    const vieja = await ctx
      .http()
      .patch(`/api/v1/diseno/versiones/${vid}`)
      .set(o.dis.auth)
      .send({ version: 0, titulo: 'Otra' });
    esProblema(vieja, 409, 'DISENO_MODIFICADO');

    const q = await ctx
      .http()
      .delete(`/api/v1/diseno/versiones/${vid}/archivos/${archivo}`)
      .set(o.dis.auth);
    expect(q.status).toBe(204);
    expect(
      await ctx.prisma.archivo.findUnique({ where: { id: archivo } }),
    ).toBeNull();

    const d = await ctx
      .http()
      .delete(`/api/v1/diseno/versiones/${vid}`)
      .set(o.dis.auth);
    expect(d.status).toBe(204);
    expect(
      await ctx.prisma.versionDiseno.findUnique({ where: { id: vid } }),
    ).toBeNull();

    // Una v1 ya publicada a la Arquitecta no se descarta.
    const { vid: v1 } = await api.v1PorLiberar(o);
    esProblema(
      await ctx.http().delete(`/api/v1/diseno/versiones/${v1}`).set(o.dis.auth),
      409,
      'TRANSICION_INVALIDA',
    );
  });
});
