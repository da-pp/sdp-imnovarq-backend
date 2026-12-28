// Spec 007, T013: revisión de la entrega (RF-6, RF-7).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTareas } from './apoyo/tareas.js';

describe('Revisión (RF-6, RF-7)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiTareas>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiTareas(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  it('aprobar publica solo las elegidas, califica, aprueba el hito y avisa a todos (CA-6.2, CA-6.3, CA-6.5)', async () => {
    const o = await api.obraEnRevision();
    const { obra, tareaId, contratista, fotoIds } = o;
    const cuota = await ctx.prisma.cuota.create({
      data: {
        presupuestoId: o.presupuesto.id,
        obraId: obra.id,
        numero: 2,
        concepto: 'Fin de demolición',
        monto: '500.00',
        moneda: 'ARS',
        disparadorTipo: 'HITO_CRONOGRAMA',
        disparadorValor: { hito: 'Fin de demolición' },
      },
    });
    const hito = await ctx.prisma.hito.create({
      data: {
        obraId: obra.id,
        tareaId,
        nombre: 'Fin de demolición',
        cuotaId: cuota.id,
      },
    });
    const r = await api.accion(tareaId, 'aprobar', arq, {
      publicar: [fotoIds[0]],
      calificacion: api.calificacion,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ estado: 'APROBADA', hitoAprobado: true });

    const fotos = await ctx.prisma.fotoTarea.findMany({ where: { tareaId } });
    expect(fotos.filter((f) => f.publicada).map((f) => f.id)).toEqual([
      fotoIds[0],
    ]);
    const t = await ctx.prisma.tarea.findUniqueOrThrow({
      where: { id: tareaId },
    });
    expect(t.aprobadaEn).not.toBeNull();
    const cal = await ctx.prisma.calificacionContratista.findUniqueOrThrow({
      where: { tareaId },
    });
    expect(cal).toMatchObject({
      contratistaId: contratista.usuarioId,
      calidad: 5,
      puntualidad: 4,
      limpieza: 3,
    });
    expect(
      (await ctx.prisma.hito.findUniqueOrThrow({ where: { id: hito.id } }))
        .aprobadoEn,
    ).not.toBeNull();
    await esperarA(
      async () =>
        (await ctx.prisma.cuota.findUniqueOrThrow({ where: { id: cuota.id } }))
          .estado === 'HABILITADA',
    );

    const cliente = await ctx.prisma.cliente.findUniqueOrThrow({
      where: { id: obra.clienteId },
      include: { usuario: true },
    });
    const mailCliente = await esperarA(async () =>
      ctx.dobles.notificador
        .de(cliente.usuario?.email ?? cliente.email!, 'AVANCE_OBRA')
        .at(-1),
    );
    expect(mailCliente.datos).toMatchObject({ avance: '100.00', fotos: 1 });
    // Ni la tarea ni el monto (CA-1.3).
    expect(JSON.stringify(mailCliente.datos)).not.toMatch(/600|tarea|monto/i);
    const aPagar = await esperarA(async () =>
      ctx.dobles.notificador.de(adm.email, 'TAREA_A_PAGAR').at(-1),
    );
    expect(aPagar.datos).toMatchObject({ tareaId, monto: '600.00' });
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(contratista.email, 'TAREA_APROBADA').length >
        0,
    );
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: { accion: 'TAREA_APROBADA', entidadId: tareaId },
      }),
    ).toBe(1);

    // Aparece en "a pagar" de Administración, sin fotos (CA-6.2).
    const lista = await api.get(
      `/tareas/a-pagar?contratistaId=${contratista.usuarioId}`,
      adm,
    );
    expect(lista.status, JSON.stringify(lista.body)).toBe(200);
    expect(lista.body).toEqual([
      expect.objectContaining({
        tareaId,
        monto: '600.00',
        obra: { id: obra.id, nombre: obra.nombre },
      }),
    ]);
    esProblema(
      await api.get('/tareas/a-pagar', contratista),
      403,
      'SIN_PERMISO',
    );

    // Galería del cliente: solo la publicada, sin tarea, monto ni ubicación (RF-10).
    const sesionCliente = o.cliente;
    const g = await api.get(`/obras/${obra.id}/galeria`, sesionCliente);
    expect(g.status, JSON.stringify(g.body)).toBe(200);
    expect(g.body).toEqual([
      expect.objectContaining({
        id: fotoIds[0],
        contratista: expect.objectContaining({ id: contratista.usuarioId }),
      }),
    ]);
    expect(JSON.stringify(g.body)).not.toMatch(/tarea|monto|latitud|600/i);
    const etapaId = g.body[0].etapa.id;
    expect(
      (
        await api.get(
          `/obras/${obra.id}/galeria?etapaId=${etapaId}`,
          sesionCliente,
        )
      ).body,
    ).toHaveLength(1);
    expect(
      (
        await api.get(
          `/obras/${obra.id}/galeria?etapaId=${crypto.randomUUID()}`,
          sesionCliente,
        )
      ).body,
    ).toEqual([]);
    const img = await api.get(
      `/obras/${obra.id}/galeria/${fotoIds[0]}`,
      sesionCliente,
    );
    expect(img.status).toBe(200);
    esProblema(
      await api.get(`/obras/${obra.id}/galeria/${fotoIds[1]}`, sesionCliente),
      404,
      'NO_ENCONTRADO',
    );
    esProblema(
      await api.get(`/obras/${obra.id}/galeria`, adm),
      403,
      'SIN_PERMISO',
    );
  });

  it('calificación fuera de 1..5, foto de otra ronda o sin entrega → error', async () => {
    const { tareaId, fotoIds } = await api.obraEnRevision();
    for (const nota of [0, 6])
      esProblema(
        await api.accion(tareaId, 'aprobar', arq, {
          publicar: fotoIds,
          calificacion: { ...api.calificacion, calidad: nota },
        }),
        400,
        'VALIDACION',
      );
    esProblema(
      await api.accion(tareaId, 'aprobar', arq, {
        publicar: [crypto.randomUUID()],
        calificacion: api.calificacion,
      }),
      400,
      'VALIDACION',
    );
    esProblema(
      await api.accion(tareaId, 'aprobar', arq, { publicar: fotoIds }),
      400,
      'VALIDACION',
    );
    // Solo la Arquitecta revisa (evidencias/APROBAR).
    const { contratista } = await api.obraEnRevision();
    esProblema(
      await api.accion(tareaId, 'pedir-correcciones', contratista, {
        comentario: 'Nada',
      }),
      403,
      'SIN_PERMISO',
    );
  });

  it('ciclo de dos rondas: correcciones con comentario, sin aviso al cliente; sube el % de correcciones (CA-6.4, CA-7.1, CA-7.2)', async () => {
    const { obra, tareaId, contratista } = await api.obraEnRevision();
    esProblema(
      await api.accion(tareaId, 'pedir-correcciones', arq, { comentario: '' }),
      400,
      'VALIDACION',
    );
    const c = await api.accion(tareaId, 'pedir-correcciones', arq, {
      comentario: 'Falta sellar las juntas',
    });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body.estado).toBe('CON_CORRECCIONES');
    const m = await esperarA(async () =>
      ctx.dobles.notificador
        .de(contratista.email, 'TAREA_CON_CORRECCIONES')
        .at(-1),
    );
    expect(m.datos.comentario).toBe('Falta sellar las juntas');
    const detalle = await api.get(`/tareas/${tareaId}/fotos`, contratista);
    expect(detalle.body.rondas[0].revision).toMatchObject({
      resultado: 'CON_CORRECCIONES',
      comentario: 'Falta sellar las juntas',
    });

    const segunda = await api.entregar(
      tareaId,
      contratista,
      1,
      'Juntas selladas',
    );
    const r = await api.accion(tareaId, 'aprobar', arq, {
      publicar: segunda,
      calificacion: api.calificacion,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const rondas = await ctx.prisma.evidenciaTarea.findMany({
      where: { tareaId },
      orderBy: { ronda: 'asc' },
    });
    expect(rondas.map((x) => [x.ronda, x.tipo])).toEqual([
      [1, 'ENTREGA'],
      [2, 'CORRECCION'],
    ]);
    // El cliente no recibió nada de las correcciones, solo el avance.
    const cliente = await ctx.prisma.cliente.findUniqueOrThrow({
      where: { id: obra.clienteId },
      include: { usuario: true },
    });
    const email = cliente.usuario?.email ?? cliente.email!;
    expect(
      ctx.dobles.notificador
        .de(email)
        .filter((x) => x.tipo.startsWith('TAREA_')),
    ).toEqual([]);

    // CA-7.2: en candidatos de otra tarea, el contratista figura con 100 % de correcciones.
    const otra = await api.obraConPrevisto();
    // Desde la 010 los candidatos son del gremio de la tarea (CA-1.3).
    await api.sumarGremio(contratista.usuarioId, otra.tareaId);
    const cand = await api.get(`/tareas/${otra.tareaId}/candidatos`);
    const fila = cand.body.find(
      (x: { id: string }) => x.id === contratista.usuarioId,
    );
    expect(fila).toMatchObject({
      pctCorrecciones: '100.00',
      calificacion: '4.0',
    });
  });
});
