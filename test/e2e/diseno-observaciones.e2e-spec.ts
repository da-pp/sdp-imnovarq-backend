// Spec 008, T007: marcadores, hilos y ciclo de las observaciones (RF-3, RF-4).
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiDiseno, jpegConExif, pdf } from './apoyo/diseno.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Observaciones (RF-3, RF-4)', () => {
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

  it('el cliente marca un punto de la imagen o de una página del PDF; avisa al Diseñador (CA-3.1, CA-3.3)', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const c = await api.crear(o.obra.id, 'Cocina', o.dis);
    const vid = c.body.id as string;
    const img = await api.subirAVersion(vid, o.dis);
    const planos = await api.subirAVersion(vid, o.dis, pdf(2), {
      nombre: 'planos.pdf',
      tipo: 'application/pdf',
    });
    await api.accion(vid, 'publicar', o.dis);
    await api.accion(vid, 'liberar', arq);

    const m = await api.marcar(vid, img, o.cliente, { x: 0.25, y: 0.75 });
    expect(m.status, JSON.stringify(m.body)).toBe(201);
    expect(m.body).toMatchObject({
      numero: 1,
      rotulo: '1',
      interno: false,
      estado: 'PENDIENTE',
      x: 0.25,
      y: 0.75,
      pagina: null,
      mensajes: [expect.objectContaining({ texto: 'Más luz acá' })],
    });
    const p = await api.marcar(vid, planos, o.cliente, { pagina: 2 });
    expect(p.body).toMatchObject({ numero: 2, pagina: 2 });
    for (const malo of [
      { archivoId: planos, pagina: 3 },
      { archivoId: planos },
      { archivoId: img, pagina: 1 },
    ])
      esProblema(
        await api.marcar(vid, malo.archivoId, o.cliente, malo),
        400,
        'VALIDACION',
      );
    // El Diseñador no marca.
    esProblema(await api.marcar(vid, img, o.dis), 403, 'SIN_PERMISO');
    await esperarA(async () =>
      ctx.dobles.notificador.de(o.dis.email, 'DISENO_OBSERVACION').length === 2
        ? true
        : null,
    );
    expect(
      ctx.dobles.notificador.ultimo(o.dis.email, 'DISENO_OBSERVACION').datos,
    ).toMatchObject({ ambiente: 'Cocina', marcador: '2' });
  });

  it('los marcadores internos de la Arquitecta no existen para el cliente (CA-2.1)', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const { vid, archivoId } = await api.v1PorLiberar(o);
    const i = await api.marcar(vid, archivoId, arq, {
      texto: 'Ojo con la campana',
    });
    expect(i.status, JSON.stringify(i.body)).toBe(201);
    expect(i.body).toMatchObject({ interno: true, rotulo: 'I-1' });
    await api.accion(vid, 'liberar', arq);
    const c = await api.marcar(vid, archivoId, o.cliente);
    expect(c.body.rotulo).toBe('1');

    const delCliente = await api.get(
      `/diseno/versiones/${vid}/marcadores`,
      o.cliente,
    );
    expect(delCliente.body.map((m: { rotulo: string }) => m.rotulo)).toEqual([
      '1',
    ]);
    const delDis = await api.get(`/diseno/versiones/${vid}/marcadores`, o.dis);
    expect(delDis.body.map((m: { rotulo: string }) => m.rotulo)).toEqual([
      '1',
      'I-1',
    ]);
    esProblema(
      await api.post(
        `/diseno/marcadores/${i.body.id}/mensajes`,
        { id: crypto.randomUUID(), texto: 'Hola' },
        o.cliente,
      ),
      404,
      'NO_ENCONTRADO',
    );
    const obs = await api.get(
      `/obras/${o.obra.id}/diseno/observaciones`,
      o.cliente,
    );
    expect(JSON.stringify(obs.body)).not.toContain('campana');
    // El interno lo aprueba la Arquitecta, no el cliente.
    await api.observacion(i.body.id, 'CORREGIR', o.dis);
    esProblema(
      await api.observacion(i.body.id, 'APROBAR', o.cliente),
      404,
      'NO_ENCONTRADO',
    );
    const ok = await api.observacion(i.body.id, 'APROBAR', arq);
    expect(ok.body.estado).toBe('APROBADO');
  });

  it('el hilo: respuestas y foto de referencia sin EXIF (CA-3.2, CA-4.2)', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const { vid, archivoId } = await api.v1Publicada(o);
    // Sin id del cliente, no (Const. VI).
    const sinId = await api.iniciar('diseno-adjunto', vid, o.cliente, 100, {
      nombre: 'referencia.jpg',
      tipo: 'image/jpeg',
    });
    expect(sinId.status).toBe(400);
    const adjuntoNuevo = crypto.randomUUID();
    const sub = await api.subir(
      'diseno-adjunto',
      vid,
      o.cliente,
      await jpegConExif(),
      { nombre: 'referencia.jpg', tipo: 'image/jpeg', archivoId: adjuntoNuevo },
    );
    expect(sub.status, sub.text).toBe(204);
    const adjunto = await ctx.prisma.archivo.findUniqueOrThrow({
      where: { id: adjuntoNuevo },
    });
    const m = await api.marcar(vid, archivoId, o.cliente, {
      adjuntoId: adjunto.id,
    });
    expect(m.status, JSON.stringify(m.body)).toBe(201);
    expect(m.body.mensajes[0].adjuntoId).toBe(adjunto.id);
    const foto = await api
      .get(`/diseno/versiones/${vid}/archivos/${adjunto.id}`, o.dis)
      .buffer(true);
    expect(foto.status).toBe(200);
    expect((await sharp(foto.body as Buffer).metadata()).exif).toBeUndefined();
    // El mismo adjunto no se usa dos veces.
    esProblema(
      await api.marcar(vid, archivoId, o.cliente, { adjuntoId: adjunto.id }),
      400,
      'VALIDACION',
    );

    const id = crypto.randomUUID();
    const r = await api.post(
      `/diseno/marcadores/${m.body.id}/mensajes`,
      { id, texto: '¿Más luz cálida o fría?' },
      o.dis,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    // Reintento: el mismo mensaje.
    const otra = await api.post(
      `/diseno/marcadores/${m.body.id}/mensajes`,
      { id, texto: '¿Más luz cálida o fría?' },
      o.dis,
    );
    expect(otra.body.id).toBe(id);
    await api.post(
      `/diseno/marcadores/${m.body.id}/mensajes`,
      { id: crypto.randomUUID(), texto: 'Cálida' },
      o.cliente,
    );
    const hilo = await api.get(
      `/diseno/versiones/${vid}/marcadores`,
      o.cliente,
    );
    expect(
      hilo.body[0].mensajes.map((x: { texto: string }) => x.texto),
    ).toEqual(['Más luz acá', '¿Más luz cálida o fría?', 'Cálida']);
  });

  it('ciclo: en revisión, corregida al publicar la v2, devuelta con comentario y aprobada (CA-4.1, CA-4.3)', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const { vid, archivoId } = await api.v1Publicada(o);
    const m = (await api.marcar(vid, archivoId, o.cliente)).body;
    expect((await api.observacion(m.id, 'REVISAR', o.dis)).body.estado).toBe(
      'EN_REVISION',
    );
    esProblema(
      await api.observacion(m.id, 'REVISAR', o.cliente),
      403,
      'SIN_PERMISO',
    );
    esProblema(
      await api.observacion(m.id, 'APROBAR', o.cliente),
      409,
      'TRANSICION_INVALIDA',
    );

    const v2 = await api.siguiente(o, 'Cocina', [m.id]);
    expect(v2.respuesta.body.numero).toBe(2);
    const corregida = await ctx.prisma.marcadorDiseno.findUniqueOrThrow({
      where: { id: m.id },
    });
    expect(corregida).toMatchObject({
      estado: 'CORREGIDO',
      resueltoEnVersionId: v2.vid,
    });

    esProblema(
      await api.observacion(m.id, 'DEVOLVER', o.cliente),
      400,
      'VALIDACION',
    );
    const d = await api.observacion(m.id, 'DEVOLVER', o.cliente, {
      comentario: 'Sigue oscuro',
    });
    expect(d.body.estado).toBe('PENDIENTE');
    await esperarA(async () =>
      ctx.dobles.notificador.de(o.dis.email, 'DISENO_OBSERVACION_DEVUELTA')
        .length
        ? true
        : null,
    );
    await api.observacion(m.id, 'CORREGIR', o.dis);
    const a = await api.observacion(m.id, 'APROBAR', o.cliente);
    expect(a.body.estado).toBe('APROBADO');
    expect(
      await ctx.prisma.cambioEstadoObservacion.findMany({
        where: { marcadorId: m.id },
        orderBy: { fecha: 'asc' },
        select: { de: true, a: true },
      }),
    ).toEqual([
      { de: 'PENDIENTE', a: 'EN_REVISION' },
      { de: 'EN_REVISION', a: 'CORREGIDO' },
      { de: 'CORREGIDO', a: 'PENDIENTE' },
      { de: 'PENDIENTE', a: 'CORREGIDO' },
      { de: 'CORREGIDO', a: 'APROBADO' },
    ]);
    // Con una versión vieja: 409.
    esProblema(
      await api.post(
        `/diseno/marcadores/${m.id}/transiciones`,
        { version: 0, accion: 'REVISAR' },
        o.dis,
      ),
      409,
      'DISENO_MODIFICADO',
    );
  });

  it('publicar resolviendo algo ajeno o ya cerrado no corrige nada', async () => {
    const o = await api.obraConDiseno(['Cocina', 'Baño']);
    const cocina = await api.v1Publicada(o, 'Cocina');
    const bano = await api.v1Publicada(o, 'Baño');
    const enBano = (await api.marcar(bano.vid, bano.archivoId, o.cliente)).body;
    const c = await api.crear(o.obra.id, 'Cocina', o.dis);
    await api.subirAVersion(c.body.id, o.dis);
    esProblema(
      await api.accion(c.body.id, 'publicar', o.dis, { resuelve: [enBano.id] }),
      400,
      'VALIDACION',
    );
    expect(
      (
        await ctx.prisma.marcadorDiseno.findUniqueOrThrow({
          where: { id: enBano.id },
        })
      ).estado,
    ).toBe('PENDIENTE');
    expect(cocina.vid).toBeTruthy();
  });
});
