// Spec 007, T012: fotos por tus y entregas (RF-4, RF-5, RF-7).
import { Logger } from '@nestjs/common';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTareas } from './apoyo/tareas.js';
import { ParametrosTareas } from '../../src/modules/tareas/parametros.js';
import {
  MATERIALES_TAREA,
  type MaterialesTareaPort,
} from '../../src/modules/tareas/puertos/puertos.js';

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

  it('la ubicación no llega a ningún log durante la subida y la miniatura (RNF, constitución)', async () => {
    const { tareaId, contratista } = await enCurso();
    const capturado: string[] = [];
    const guardar = (...xs: unknown[]) => {
      capturado.push(
        xs
          .map((x) => (typeof x === 'string' ? x : JSON.stringify(x)))
          .join(' '),
      );
    };
    const espias = [
      ...(
        ['log', 'warn', 'error', 'debug', 'verbose', 'fatal'] as const
      ).flatMap((m) => [
        vi.spyOn(Logger.prototype, m).mockImplementation(guardar),
        vi.spyOn(Logger, m).mockImplementation(guardar),
      ]),
      ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
        vi.spyOn(console, m).mockImplementation(guardar),
      ),
      vi
        .spyOn(process.stdout, 'write')
        .mockImplementation((x) => (guardar(String(x)), true)),
      vi
        .spyOn(process.stderr, 'write')
        .mockImplementation((x) => (guardar(String(x)), true)),
    ];
    try {
      const fotoId = await api.subirFoto(
        tareaId,
        contratista,
        await conExif(),
        {
          tomadaEn: new Date(
            ctx.dobles.reloj.ahora().getTime() - 60_000,
          ).toISOString(),
          origenFecha: 'EXIF',
          latitud: '-34.987654',
          longitud: '-58.123456',
          precisionM: '5',
          origenUbicacion: 'DISPOSITIVO',
        },
      );
      await esperarA(async () => {
        const x = await ctx.prisma.fotoTarea.findUniqueOrThrow({
          where: { id: fotoId },
          include: { archivo: true },
        });
        return x.archivo.miniaturaKey ? x : null;
      });
    } finally {
      for (const e of espias) e.mockRestore();
    }
    const todo = capturado.join('\n');
    for (const dato of [
      '34.987654',
      '58.123456',
      Buffer.from('-34.987654').toString('base64'),
    ])
      expect(todo).not.toContain(dato);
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

  it('límite de fotos por entrega (spec §6)', async () => {
    const { tareaId, contratista } = await enCurso();
    const p = ctx.app.get(ParametrosTareas, { strict: false });
    const espia = vi.spyOn(p, 'fotosPorEntrega', 'get').mockReturnValue(1);
    try {
      await api.subirFoto(tareaId, contratista, await conExif());
      expect((await api.iniciarFoto(tareaId, contratista, 100)).status).toBe(
        400,
      );
    } finally {
      espia.mockRestore();
    }
  });
});

describe('Inicio y entregas (RF-4, RF-5, CA-7.1)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiTareas>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiTareas(ctx, arq, await sesionComo(ctx, 'ADMINISTRACION'));
  });
  afterAll(() => ctx?.cerrar());

  const JPEG = () =>
    sharp({
      create: { width: 8, height: 8, channels: 3, background: '#808080' },
    })
      .jpeg()
      .toBuffer();

  async function enCurso() {
    const o = await api.obraAceptada();
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: { estado: 'EN_CURSO' },
    });
    expect((await api.accion(o.tareaId, 'iniciar', o.contratista)).status).toBe(
      200,
    );
    return o;
  }

  it('iniciar: obra pendiente → 409; materiales sin entregar (009) → MATERIALES_NO_ENTREGADOS (CA-4.1)', async () => {
    const { obra, tareaId, contratista } = await api.obraAceptada();
    esProblema(
      await api.accion(tareaId, 'iniciar', contratista),
      409,
      'TRANSICION_INVALIDA',
    );
    await ctx.prisma.obra.update({
      where: { id: obra.id },
      data: { estado: 'EN_CURSO' },
    });
    const m = ctx.app.get<MaterialesTareaPort>(MATERIALES_TAREA, {
      strict: false,
    });
    const espia = vi.spyOn(m, 'entregados').mockResolvedValue(false);
    try {
      esProblema(
        await api.accion(tareaId, 'iniciar', contratista),
        409,
        'MATERIALES_NO_ENTREGADOS',
      );
    } finally {
      espia.mockRestore();
    }
    expect((await api.accion(tareaId, 'iniciar', contratista)).status).toBe(
      200,
    );
  });

  it('entregar sin fotos → 422; con fotos pasa a En revisión, avisa y es idempotente (CA-5.1, CA-5.2)', async () => {
    const { tareaId, contratista } = await enCurso();
    const entregaId = crypto.randomUUID();
    esProblema(
      await api.accion(tareaId, 'entregas', contratista, {
        id: entregaId,
        comentario: 'Listo',
        fotoIds: [],
      }),
      422,
      'FOTO_REQUERIDA',
    );
    const f1 = await api.subirFoto(tareaId, contratista, await JPEG(), {
      latitud: '-34.6',
      longitud: '-58.4',
    });
    const f2 = await api.subirFoto(tareaId, contratista, await JPEG());
    // Una foto sin entregar se puede borrar.
    const b = await ctx
      .http()
      .delete(`/api/v1/tareas/${tareaId}/fotos/${f2}`)
      .set(contratista.auth);
    expect(b.status).toBe(204);
    const v = await api.version(tareaId);
    const cuerpo = {
      id: entregaId,
      version: v,
      comentario: 'Listo el revoque',
      fotoIds: [f1],
    };
    const r = await api.post(
      `/tareas/${tareaId}/entregas`,
      cuerpo,
      contratista,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({
      tareaId,
      estado: 'EN_REVISION',
      version: v + 1,
      ronda: 1,
    });
    // El reintento devuelve lo mismo sin otra ronda.
    const otra = await api.post(
      `/tareas/${tareaId}/entregas`,
      cuerpo,
      contratista,
    );
    expect(otra.status).toBe(200);
    expect(otra.body.ronda).toBe(1);
    expect(await ctx.prisma.evidenciaTarea.count({ where: { tareaId } })).toBe(
      1,
    );
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(arq.email, 'TAREA_EN_REVISION').length > 0,
    );
    // Una foto entregada ya no se borra.
    esProblema(
      await ctx
        .http()
        .delete(`/api/v1/tareas/${tareaId}/fotos/${f1}`)
        .set(contratista.auth),
      409,
      'TRANSICION_INVALIDA',
    );

    // El contratista ve sus fotos sin ubicación; la Arquitecta, con ubicación (CA-6.6).
    const suyas = await api.get(`/tareas/${tareaId}/fotos`, contratista);
    expect(suyas.status).toBe(200);
    expect(suyas.body.rondas).toHaveLength(1);
    expect(suyas.body.rondas[0]).toMatchObject({
      ronda: 1,
      tipo: 'ENTREGA',
      comentario: 'Listo el revoque',
    });
    expect(suyas.body.rondas[0].fotos[0].ubicacion).toBeUndefined();
    expect(JSON.stringify(suyas.body)).not.toMatch(/latitud/);
    const todas = await api.get(`/tareas/${tareaId}/fotos`);
    expect(todas.body.rondas[0].fotos[0].ubicacion).toMatchObject({
      latitud: '-34.6',
    });
    const archivo = await api.get(
      `/tareas/${tareaId}/fotos/${f1}`,
      contratista,
    );
    expect(archivo.status).toBe(200);
    expect(archivo.headers['content-type']).toContain('image/jpeg');
    const otro = await sesionComo(ctx, 'CONTRATISTA');
    esProblema(
      await api.get(`/tareas/${tareaId}/fotos/${f1}`, otro),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('con correcciones, la segunda ronda es CORRECCION (CA-7.1); fotos de otra tarea → 400', async () => {
    const { tareaId, contratista } = await enCurso();
    const f1 = await api.subirFoto(tareaId, contratista, await JPEG());
    await api.accion(tareaId, 'entregas', contratista, {
      id: crypto.randomUUID(),
      comentario: 'Primera',
      fotoIds: [f1],
    });
    // Sin la revisión (T024), se fuerza el pedido de correcciones.
    await ctx.prisma.tarea.update({
      where: { id: tareaId },
      data: { estado: 'CON_CORRECCIONES' },
    });
    esProblema(
      await api.accion(tareaId, 'entregas', contratista, {
        id: crypto.randomUUID(),
        comentario: 'Reusa la anterior',
        fotoIds: [f1],
      }),
      400,
      'VALIDACION',
    );
    const f2 = await api.subirFoto(tareaId, contratista, await JPEG());
    const r = await api.accion(tareaId, 'entregas', contratista, {
      id: crypto.randomUUID(),
      comentario: 'Corregido',
      fotoIds: [f2],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.ronda).toBe(2);
    const e = await ctx.prisma.evidenciaTarea.findFirstOrThrow({
      where: { tareaId, ronda: 2 },
    });
    expect(e.tipo).toBe('CORRECCION');
  });
});
