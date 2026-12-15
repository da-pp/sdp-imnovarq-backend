// Spec 007, T012: fotos por tus y entregas (RF-4, RF-5, RF-7).
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTareas } from './apoyo/tareas.js';

/** JPEG chico con EXIF (fecha y GPS de mentira) para ver que el servidor lo saca. */
const conExif = () =>
  sharp({
    create: { width: 32, height: 24, channels: 3, background: '#c0a080' },
  })
    .jpeg()
    .withExif({ IFD0: { Copyright: 'Contratista', Artist: 'Juan' } })
    .toBuffer();

describe('Fotos de evidencia por tus (RF-5)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiTareas>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiTareas(ctx, arq, await sesionComo(ctx, 'ADMINISTRACION'));
  });
  afterAll(() => ctx?.cerrar());

  /** Tarea aceptada e iniciada, con la obra en curso. */
  async function enCurso() {
    const o = await api.obraAceptada();
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: { estado: 'EN_CURSO' },
    });
    const r = await api.accion(o.tareaId, 'iniciar', o.contratista);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return o;
  }

  it('sube con metadatos; el archivo guardado no tiene EXIF (CA-5.1, CA-5.3)', async () => {
    const { tareaId, contratista } = await enCurso();
    const jpeg = await conExif();
    expect((await sharp(jpeg).metadata()).exif).toBeDefined();
    const tomada = new Date(ctx.dobles.reloj.ahora().getTime() - 3_600_000);
    const fotoId = await api.subirFoto(tareaId, contratista, jpeg, {
      tomadaEn: tomada.toISOString(),
      origenFecha: 'EXIF',
      latitud: '-34.6037',
      longitud: '-58.3816',
      precisionM: '8',
      origenUbicacion: 'DISPOSITIVO',
    });
    const foto = await ctx.prisma.fotoTarea.findUniqueOrThrow({
      where: { id: fotoId },
      include: { archivo: true },
    });
    expect(foto).toMatchObject({
      tareaId,
      evidenciaId: null,
      subidaPor: contratista.usuarioId,
      origenFecha: 'EXIF',
      precisionM: 8,
      origenUbicacion: 'DISPOSITIVO',
    });
    expect(foto.tomadaEn?.toISOString()).toBe(tomada.toISOString());
    expect(foto.latitud?.toString()).toBe('-34.6037');
    const guardado = await ctx.dobles.almacenamiento.descargar(
      foto.archivo.storageKey,
    );
    const meta = await sharp(guardado).metadata();
    expect(meta.format).toBe('jpeg');
    expect(meta.exif).toBeUndefined();
  });

  it('se retoma una subida cortada (CA-5.1)', async () => {
    const { tareaId, contratista } = await enCurso();
    const jpeg = await conExif();
    const fotoId = crypto.randomUUID();
    const inicio = await api.iniciarFoto(tareaId, contratista, jpeg.length, {
      fotoId,
    });
    expect(inicio.status).toBe(201);
    const mitad = Math.floor(jpeg.length / 2);
    expect(
      (
        await api.enviarTrozo(
          inicio.headers.location,
          contratista,
          0,
          jpeg.subarray(0, mitad),
        )
      ).status,
    ).toBe(204);
    expect(
      await ctx.prisma.fotoTarea.findUnique({ where: { id: fotoId } }),
    ).toBeNull();
    const fin = await api.enviarTrozo(
      inicio.headers.location,
      contratista,
      mitad,
      jpeg.subarray(mitad),
    );
    expect(fin.status).toBe(204);
    expect(
      await ctx.prisma.fotoTarea.findUnique({ where: { id: fotoId } }),
    ).not.toBeNull();
  });

  it('415 si no es JPEG, PNG ni WebP; 413 por encima de 10 MB; sin fotoId, 400', async () => {
    const { tareaId, contratista } = await enCurso();
    expect(
      (
        await api.iniciarFoto(tareaId, contratista, 100, {
          tipo: 'application/pdf',
        })
      ).status,
    ).toBe(415);
    expect(
      (await api.iniciarFoto(tareaId, contratista, 100, { tipo: 'image/heic' }))
        .status,
    ).toBe(415);
    expect(
      (await api.iniciarFoto(tareaId, contratista, 10 * 1024 * 1024 + 1))
        .status,
    ).toBe(413);
    expect(
      (await api.iniciarFoto(tareaId, contratista, 100, { fotoId: 'x' }))
        .status,
    ).toBe(400);
  });

  it('solo el contratista de la tarea, y con la tarea en curso o con correcciones', async () => {
    const { tareaId, contratista } = await api.obraAceptada();
    // Aceptada, todavía sin iniciar.
    expect((await api.iniciarFoto(tareaId, contratista, 100)).status).toBe(409);
    const otro = await sesionComo(ctx, 'CONTRATISTA');
    expect((await api.iniciarFoto(tareaId, otro, 100)).status).toBe(404);
    // La Arquitecta tiene el permiso, pero no sube evidencias.
    expect((await api.iniciarFoto(tareaId, arq, 100)).status).toBe(403);
    // Un cliente ni siquiera tiene el permiso de tareas.
    const cliente = await sesionComo(ctx, 'CLIENTE');
    expect((await api.iniciarFoto(tareaId, cliente, 100)).status).toBe(403);
    esProblema(await api.get(`/tareas/${tareaId}`, otro), 404, 'NO_ENCONTRADO');
  });
});
