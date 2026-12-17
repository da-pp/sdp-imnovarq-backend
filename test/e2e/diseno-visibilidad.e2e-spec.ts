// Spec 008, T009: quién ve y quién escribe el diseño (RF-5, RF-9, Const. II).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiDiseno, png } from './apoyo/diseno.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Visibilidad del diseño (RF-5, RF-9)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiDiseno>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiDiseno(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  it('Administración y contratistas no ven el diseño; otro diseñador u otro cliente, como si no existiera', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const { vid } = await api.v1Publicada(o);
    esProblema(
      await api.get(`/obras/${o.obra.id}/diseno`, adm),
      403,
      'SIN_PERMISO',
    );
    const cont = await sesionComo(ctx, 'CONTRATISTA');
    esProblema(
      await api.get(`/obras/${o.obra.id}/diseno`, cont),
      403,
      'SIN_PERMISO',
    );
    const otroDis = await sesionComo(ctx, 'DISENADOR');
    esProblema(
      await api.get(`/obras/${o.obra.id}/diseno`, otroDis),
      404,
      'NO_ENCONTRADO',
    );
    esProblema(
      await api.get(`/diseno/versiones/${vid}`, otroDis),
      404,
      'NO_ENCONTRADO',
    );
    const otra = await api.obraConDiseno(['Living']);
    esProblema(
      await api.get(`/diseno/versiones/${vid}`, otra.cliente),
      404,
      'NO_ENCONTRADO',
    );
    esProblema(
      await api.get(`/obras/${o.obra.id}/diseno/versiones`, otra.cliente),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('una obra sin diseño no tiene diseño para nadie', async () => {
    const o = await api.obraCreada();
    esProblema(
      await api.get(`/obras/${o.obra!.id}/diseno`, arq),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('el cliente recorre solo lo que le llegó: ni borradores, ni la v1 por liberar, ni sus archivos (RF-5)', async () => {
    const o = await api.obraConDiseno(['Cocina', 'Baño']);
    const cocina = await api.v1Publicada(o, 'Cocina');
    const bano = await api.v1PorLiberar(o, 'Baño');
    const borrador = (await api.crear(o.obra.id, 'Cocina', o.dis)).body
      .id as string;
    const archivoBorrador = await api.subirAVersion(
      borrador,
      o.dis,
      await png(),
      {
        nombre: 'nuevo.png',
        tipo: 'image/png',
      },
    );

    const lista = await api.get(
      `/obras/${o.obra.id}/diseno/versiones`,
      o.cliente,
    );
    expect(lista.body.map((v: { id: string }) => v.id)).toEqual([cocina.vid]);
    const resumen = await api.get(`/obras/${o.obra.id}/diseno`, o.cliente);
    expect(resumen.body.ambientes).toEqual([
      expect.objectContaining({
        nombre: 'Cocina',
        ultima: expect.objectContaining({ id: cocina.vid }),
      }),
    ]);
    for (const ruta of [
      `/diseno/versiones/${bano.vid}`,
      `/diseno/versiones/${bano.vid}/marcadores`,
      `/diseno/versiones/${bano.vid}/archivos/${bano.archivoId}`,
      `/diseno/versiones/${borrador}`,
      `/diseno/versiones/${borrador}/archivos/${archivoBorrador}`,
    ])
      esProblema(await api.get(ruta, o.cliente), 404, 'NO_ENCONTRADO');
    // Un archivo de otra versión no se baja por esta.
    esProblema(
      await api.get(
        `/diseno/versiones/${cocina.vid}/archivos/${archivoBorrador}`,
        arq,
      ),
      404,
      'NO_ENCONTRADO',
    );
    // La Arquitecta y el Diseñador ven todo.
    const deArq = await api.get(`/obras/${o.obra.id}/diseno/versiones`, arq);
    expect(deArq.body).toHaveLength(3);
  });

  it('el contacto Solo lectura mira; el Completo marca y aprueba como el cliente', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const { vid, archivoId } = await api.v1Publicada(o);
    const lector = await api.contacto(o.ficha.id, 'SOLO_LECTURA');
    const completo = await api.contacto(o.ficha.id, 'COMPLETO');

    expect((await api.get(`/diseno/versiones/${vid}`, lector)).status).toBe(
      200,
    );
    // La web oculta las acciones a quien no puede escribir.
    const resumenDe = async (s: typeof lector) =>
      (await api.get(`/obras/${o.obra.id}/diseno`, s)).body.puedeEscribir;
    expect(await resumenDe(lector)).toBe(false);
    expect(await resumenDe(completo)).toBe(true);
    expect(await resumenDe(o.cliente)).toBe(true);
    esProblema(await api.marcar(vid, archivoId, lector), 403, 'SIN_PERMISO');
    const m = await api.marcar(vid, archivoId, completo);
    expect(m.status, JSON.stringify(m.body)).toBe(201);
    esProblema(
      await api.post(
        `/diseno/marcadores/${m.body.id}/mensajes`,
        { id: crypto.randomUUID(), texto: 'Yo también opino' },
        lector,
      ),
      403,
      'SIN_PERMISO',
    );
    const adjunto = await api.iniciar('diseno-adjunto', vid, lector, 100, {
      nombre: 'a.png',
      tipo: 'image/png',
    });
    expect(adjunto.status).toBe(403);

    await api.accion(vid, 'lista-para-aprobar', o.dis);
    esProblema(
      await api.accion(vid, 'aprobar', lector, { confirmo: true }),
      403,
      'SIN_PERMISO',
    );
    const a = await api.accion(vid, 'aprobar', completo, { confirmo: true });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    const constancia = await ctx.prisma.aprobacionDiseno.findUniqueOrThrow({
      where: { versionId: vid },
    });
    expect(constancia.usuarioId).toBe(completo.usuarioId);
  });

  it('una obra finalizada o cancelada no admite cambios en el diseño', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    const { vid, archivoId } = await api.v1Publicada(o);
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: { estado: 'CANCELADA' },
    });
    esProblema(
      await api.marcar(vid, archivoId, o.cliente),
      409,
      'TRANSICION_INVALIDA',
    );
    esProblema(
      await api.crear(o.obra.id, 'Cocina', o.dis),
      409,
      'TRANSICION_INVALIDA',
    );
    // Se sigue leyendo.
    expect((await api.get(`/diseno/versiones/${vid}`, o.cliente)).status).toBe(
      200,
    );
  });

  it('el Diseñador ve la galería de sus obras y no la de otras (RF-9)', async () => {
    const o = await api.obraConDiseno(['Cocina']);
    expect((await api.get(`/obras/${o.obra.id}/galeria`, o.dis)).status).toBe(
      200,
    );
    const otro = await sesionComo(ctx, 'DISENADOR');
    esProblema(
      await api.get(`/obras/${o.obra.id}/galeria`, otro),
      404,
      'NO_ENCONTRADO',
    );
  });
});
