// Spec 007, T014: bloqueo con efecto en el cronograma (RF-8) y reasignación (RF-9).
// Desde la 015 (regla 4) la tarea se bloquea con una incidencia Bloqueo de
// tarea y se desbloquea al resolverla: el motor de horas perdidas es el mismo.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { LUNES } from './apoyo/cronograma.js';
import { apiIncidencias } from './apoyo/incidencias.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTareas } from './apoyo/tareas.js';
import { BarridoTareas } from '../../src/modules/tareas/avisos/trabajos.js';

describe('Bloqueo (RF-8)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiTareas>;
  let inc: ReturnType<typeof apiIncidencias>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    const adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiTareas(ctx, arq, adm);
    inc = apiIncidencias(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  /** Lleva el reloj al mediodía (hora argentina) del día pedido; devuelve cómo volver. */
  function relojEn(dia: string) {
    const ms =
      new Date(`${dia}T15:00:00Z`).getTime() -
      ctx.dobles.reloj.ahora().getTime();
    ctx.dobles.reloj.avanzar(ms);
    return () => ctx.dobles.reloj.avanzar(-ms);
  }

  it('cada día de obra bloqueado alarga la tarea y corre las sucesoras; resolver la incidencia recalcula (CA-8.4, 015 CA-4.1 y CA-4.2)', async () => {
    const o = await api.obraConTres();
    const contratista = await sesionComo(ctx, 'CONTRATISTA');
    await api.aplicar(o.obra.id, [
      {
        tipo: 'contratista',
        tareaId: o.ids.a,
        contratistaId: contratista.usuarioId,
      },
    ]);
    expect((await api.enviar(o.obra.id)).body.enviadas).toHaveLength(1);
    const a = o.ids.a;
    expect(
      (await api.accion(a, 'aceptar', contratista, { sinMateriales: true }))
        .status,
    ).toBe(200);
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: { estado: 'EN_CURSO' },
    });
    expect((await api.accion(a, 'iniciar', contratista)).status).toBe(200);
    // Leído de la base: con el reloj adelantado, los tokens de sesión vencen.
    const inicioB = async () =>
      (
        await ctx.prisma.tarea.findUniqueOrThrow({ where: { id: o.ids.b } })
      ).inicio
        ?.toISOString()
        .slice(0, 10);
    expect(await inicioB()).toBe('2027-03-02');
    // b, sucesora, ya aceptada por otro contratista (CA-2.5).
    const deB = await sesionComo(ctx, 'CONTRATISTA');
    await ctx.prisma.tarea.update({
      where: { id: o.ids.b },
      data: { contratistaPrevistoId: deB.usuarioId, estado: 'ACEPTADA' },
    });

    // 015: el contratista abre una incidencia de bloqueo sobre su tarea.
    const i = await inc.bloqueo(o.obra.id, a, contratista, {
      descripcion: 'Llueve adentro',
    });
    expect(
      (await ctx.prisma.tarea.findUniqueOrThrow({ where: { id: a } })).estado,
    ).toBe('BLOQUEADA');
    await inc.entregado('tareas.bloqueada', i.id);
    // El mismo día todavía no se perdió nada.
    expect(await inicioB()).toBe('2027-03-02');
    // Como si se hubiera bloqueado el lunes de la obra a las 12.
    await ctx.prisma.bloqueoTarea.updateMany({
      where: { tareaId: a },
      data: { bloqueadaEn: new Date(`${LUNES}T15:00:00Z`) },
    });

    const barrido = ctx.app.get(BarridoTareas, { strict: false });
    const volver = relojEn('2027-03-02');
    try {
      // Al día siguiente, el barrido suma las 8 h del lunes: b pasa al miércoles.
      await barrido.bloqueos();
      const bloqueo = await ctx.prisma.bloqueoTarea.findFirstOrThrow({
        where: { tareaId: a },
      });
      expect(bloqueo.horasPerdidas.toString()).toBe('8');
      expect(await inicioB()).toBe('2027-03-03');
      // CA-2.5: el recálculo por bloqueo avisa al de b con la fecha nueva y b sigue Aceptada.
      const aviso = await esperarA(async () =>
        ctx.dobles.notificador.de(deB.email, 'TAREAS_REPROGRAMADAS').at(-1),
      );
      expect(aviso.datos.tareas).toEqual([
        expect.objectContaining({ inicio: '2027-03-03' }),
      ]);
      expect(
        (await ctx.prisma.tarea.findUniqueOrThrow({ where: { id: o.ids.b } }))
          .estado,
      ).toBe('ACEPTADA');
      // Correrlo otra vez no cuenta dos veces.
      await barrido.bloqueos();
      expect(
        (
          await ctx.prisma.bloqueoTarea.findFirstOrThrow({
            where: { tareaId: a },
          })
        ).horasPerdidas.toString(),
      ).toBe('8');
    } finally {
      volver();
    }

    // Quien la abrió no la resuelve: solo el responsable (015 CA-3.2).
    esProblema(await inc.resolver(i.id, contratista), 403, 'SIN_PERMISO');
    expect((await inc.asignar(i.id, arq.usuarioId)).status).toBe(200);
    const d = await inc.resolver(i.id, arq, { comentario: 'Se arregló' });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(
      (await ctx.prisma.tarea.findUniqueOrThrow({ where: { id: a } })).estado,
    ).toBe('EN_CURSO');
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(contratista.email, 'TAREA_DESBLOQUEADA')
          .length > 0,
    );
    // Las horas perdidas quedan: b sigue el miércoles.
    expect(await inicioB()).toBe('2027-03-03');
  });

  it('solo se bloquea una tarea en curso; la Arquitecta también bloquea (CA-8.4, 015 H5)', async () => {
    const o = await api.obraAceptada();
    const bloquear = (descripcion: string) =>
      inc.abrir(o.obra.id, {
        tipo: 'BLOQUEO_TAREA',
        tareaId: o.tareaId,
        descripcion,
      });
    esProblema(await bloquear('Sin acceso'), 409, 'TRANSICION_INVALIDA');
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: { estado: 'EN_CURSO' },
    });
    await api.accion(o.tareaId, 'iniciar', o.contratista);
    const b = await bloquear('Sin acceso');
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    esProblema(await bloquear('Otra vez'), 409, 'TRANSICION_INVALIDA');
  });
});

describe('Reasignación desde cada estado (RF-9)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiTareas>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiTareas(ctx, arq, await sesionComo(ctx, 'ADMINISTRACION'));
  });
  afterAll(() => ctx?.cerrar());

  const reasignar = async (tareaId: string) => {
    const nuevo = await sesionComo(ctx, 'CONTRATISTA');
    const r = await api.accion(tareaId, 'reasignar', arq, {
      contratistaId: nuevo.usuarioId,
      motivo: 'Cambio de contratista',
    });
    return { r, nuevo };
  };

  it.each([
    ['ACEPTADA', 'PENDIENTE_DE_INICIO'],
    ['EN_CURSO', 'EN_CURSO'],
    ['BLOQUEADA', 'EN_CURSO'],
    ['CON_CORRECCIONES', 'SUSPENDIDA'],
    ['EN_REVISION', 'EN_CURSO'],
  ] as const)('desde %s con la obra %s', async (estado, estadoObra) => {
    const o = await api.obraAceptada();
    await ctx.prisma.tarea.update({
      where: { id: o.tareaId },
      data: { estado },
    });
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: { estado: estadoObra },
    });
    const { r, nuevo } = await reasignar(o.tareaId);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.estado).toBe('ASIGNADA');
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(nuevo.email, 'TAREA_REASIGNADA').length > 0,
    );
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(o.contratista.email, 'TAREA_RETIRADA')
          .length > 0,
    );
  });

  it('el nuevo no ve las rondas del anterior; la Arquitecta ve todo el historial (CA-9.2)', async () => {
    const o = await api.obraEnRevision();
    const c = await api.accion(o.tareaId, 'pedir-correcciones', arq, {
      comentario: 'Rehacer',
    });
    expect(c.status).toBe(200);
    const { r, nuevo } = await reasignar(o.tareaId);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await api.accion(o.tareaId, 'aceptar', nuevo, { sinMateriales: true });
    const fotos = await api.get(`/tareas/${o.tareaId}/fotos`, nuevo);
    expect(fotos.status).toBe(200);
    expect(fotos.body).toEqual({ rondas: [], sinEntregar: [] });
    // La Arquitecta sigue viendo todo el historial.
    const todas = await api.get(`/tareas/${o.tareaId}/fotos`);
    expect(todas.body.rondas).toHaveLength(1);
    const d = await api.get(`/tareas/${o.tareaId}`);
    expect(d.body.historialAsignaciones).toHaveLength(2);
  });

  it('desde Aprobada → 409 (CA-9.2)', async () => {
    const aprobada = await api.obraAsignada();
    await ctx.prisma.tarea.update({
      where: { id: aprobada.tareaId },
      data: { estado: 'APROBADA' },
    });
    esProblema(
      (await reasignar(aprobada.tareaId)).r,
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('con la obra cancelada → 409 (CA-9.2)', async () => {
    const cancelada = await api.obraAsignada();
    await ctx.prisma.obra.update({
      where: { id: cancelada.obra.id },
      data: { estado: 'CANCELADA' },
    });
    esProblema(
      (await reasignar(cancelada.tareaId)).r,
      409,
      'TRANSICION_INVALIDA',
    );
  });
});
