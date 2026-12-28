// Spec 015, T005 · RF-4 y regla 4: una incidencia Bloqueo de tarea deja la
// tarea Bloqueada en el alta y mueve el cronograma con el motor de la 007
// (CA-4.1, H5); resolverla la vuelve a En curso y recalcula (CA-4.2); reabrirla
// la vuelve a bloquear si la tarea y la obra siguen en curso (CA-4.3, H7).
// Reasignar o cancelar la tarea cierra el bloqueo y la incidencia sigue su
// curso sin error (H6). El bloqueo manual de la 007 ya no existe (regla 4).
// Patrón de tareas-bloqueo-reasignacion.e2e-spec.ts.
import { randomUUID } from 'node:crypto';
import { BarridoTareas } from '../../src/modules/tareas/avisos/trabajos.js';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { LUNES } from './apoyo/cronograma.js';
import { apiIncidencias } from './apoyo/incidencias.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Bloqueo de tarea por incidencia (RF-4)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiIncidencias>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiIncidencias(ctx, arq, adm);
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

  const tareaAvisada = (para: string, tipo: 'TAREA_BLOQUEADA', id: string) =>
    ctx.dobles.notificador.de(para, tipo).filter((m) => m.datos.tareaId === id);

  it('abrir un bloqueo deja la tarea Bloqueada con el bloqueo enlazado, sin el aviso de la 007 (CA-4.1, H5, H12)', async () => {
    const o = await api.obraEnCurso();
    const i = await api.bloqueo(o.obra.id, o.tareaId, o.contratista, {
      descripcion: 'No hay agua en la obra',
    });
    expect(i.estado).toBe('ABIERTA');
    expect((await api.tarea(o.tareaId)).estado).toBe('BLOQUEADA');
    const [b] = await api.bloqueos(o.tareaId);
    expect(b).toMatchObject({
      incidenciaId: i.id,
      bloqueadaPor: o.contratista.usuarioId,
      desbloqueadaEn: null,
    });
    expect(
      (await api.auditoria(o.tareaId)).find(
        (a) => a.accion === 'TAREA_BLOQUEADA',
      )?.detalle,
    ).toMatchObject({ incidenciaId: i.id });
    await api.entregado('tareas.bloqueada', i.id);
    expect(
      (await api.eventos('tareas.bloqueada')).filter(
        (e) => e.tareaId === o.tareaId,
      ),
    ).toEqual([expect.objectContaining({ incidenciaId: i.id })]);
    // El aviso es el de la incidencia (Media: ninguno), no el "tarea bloqueada" de la 007.
    expect(tareaAvisada(arq.email, 'TAREA_BLOQUEADA', o.tareaId)).toHaveLength(
      0,
    );
  });

  it('cada día bloqueado alarga la tarea y corre la sucesora; resolver la desbloquea, cierra el bloqueo y avisa al contratista (CA-4.1, CA-4.2)', async () => {
    const o = await api.cron.obraConTres();
    const contratista = await sesionComo(ctx, 'CONTRATISTA');
    await api.cron.aplicar(o.obra.id, [
      {
        tipo: 'contratista',
        tareaId: o.ids.a,
        contratistaId: contratista.usuarioId,
      },
    ]);
    expect((await api.tareas.enviar(o.obra.id)).body.enviadas).toHaveLength(1);
    const a = o.ids.a;
    expect(
      (
        await api.tareas.accion(a, 'aceptar', contratista, {
          sinMateriales: true,
        })
      ).status,
    ).toBe(200);
    await api.forzarEstado(o.obra.id, 'EN_CURSO');
    expect((await api.tareas.accion(a, 'iniciar', contratista)).status).toBe(
      200,
    );
    const inicioB = async () =>
      (await api.tarea(o.ids.b)).inicio?.toISOString().slice(0, 10);
    expect(await inicioB()).toBe('2027-03-02');
    const deB = await sesionComo(ctx, 'CONTRATISTA');
    await ctx.prisma.tarea.update({
      where: { id: o.ids.b },
      data: { contratistaPrevistoId: deB.usuarioId, estado: 'ACEPTADA' },
    });

    const i = await api.bloqueo(o.obra.id, a, contratista);
    expect((await api.tarea(a)).estado).toBe('BLOQUEADA');
    expect(await inicioB()).toBe('2027-03-02');
    await ctx.prisma.bloqueoTarea.updateMany({
      where: { tareaId: a },
      data: { bloqueadaEn: new Date(`${LUNES}T15:00:00Z`) },
    });

    const barrido = ctx.app.get(BarridoTareas, { strict: false });
    const volver = relojEn('2027-03-02');
    try {
      await barrido.bloqueos();
      const [b] = await api.bloqueos(a);
      expect(b.horasPerdidas.toString()).toBe('8');
      expect(await inicioB()).toBe('2027-03-03');
    } finally {
      volver();
    }

    // La Arquitecta se asigna y resuelve con foto (H8).
    expect((await api.asignar(i.id, arq.usuarioId)).status).toBe(200);
    const r = await api.resolver(i.id, arq, { comentario: 'Volvió el agua' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await api.tarea(a)).estado).toBe('EN_CURSO');
    const [b] = await api.bloqueos(a);
    expect(b.desbloqueadaEn).not.toBeNull();
    expect(
      (await api.auditoria(a)).find((x) => x.accion === 'TAREA_DESBLOQUEADA')
        ?.detalle,
    ).toMatchObject({ incidenciaId: i.id });
    await esperarA(
      async () =>
        ctx.dobles.notificador
          .de(contratista.email, 'TAREA_DESBLOQUEADA')
          .some((m) => m.datos.tareaId === a),
      { timeoutMs: 10_000 },
    );
    expect(
      (await api.eventos('tareas.desbloqueada')).filter((e) => e.tareaId === a),
    ).toEqual([expect.objectContaining({ incidenciaId: i.id })]);
    // Las horas perdidas quedan: b sigue el miércoles.
    expect(await inicioB()).toBe('2027-03-03');
  });

  it('con la tarea no En curso o la obra suspendida: 409 y no queda nada (rollback, H5)', async () => {
    const o = await api.obraEnCurso();
    const fotoIds = await api.fotos(o.obra.id, arq);
    await ctx.prisma.tarea.update({
      where: { id: o.tareaId },
      data: { estado: 'ACEPTADA' },
    });
    const id = randomUUID();
    esProblema(
      await api.abrir(o.obra.id, {
        id,
        tipo: 'BLOQUEO_TAREA',
        tareaId: o.tareaId,
        fotoIds,
      }),
      409,
      'TRANSICION_INVALIDA',
    );
    expect(await ctx.prisma.incidencia.count({ where: { id } })).toBe(0);
    expect(await api.bloqueos(o.tareaId)).toHaveLength(0);

    await ctx.prisma.tarea.update({
      where: { id: o.tareaId },
      data: { estado: 'EN_CURSO' },
    });
    await api.forzarEstado(o.obra.id, 'SUSPENDIDA');
    esProblema(
      await api.abrir(o.obra.id, {
        id,
        tipo: 'BLOQUEO_TAREA',
        tareaId: o.tareaId,
        fotoIds,
      }),
      409,
      'TRANSICION_INVALIDA',
    );
    expect(await ctx.prisma.incidencia.count({ where: { id } })).toBe(0);
    expect((await api.tarea(o.tareaId)).estado).toBe('EN_CURSO');

    // Las fotos quedaron sin usar: con la obra en curso el alta funciona.
    await api.forzarEstado(o.obra.id, 'EN_CURSO');
    const r = await api.abrir(o.obra.id, {
      id,
      tipo: 'BLOQUEO_TAREA',
      tareaId: o.tareaId,
      fotoIds,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  });

  it('un segundo bloqueo sobre la tarea ya bloqueada: 409', async () => {
    const o = await api.obraEnCurso();
    await api.bloqueo(o.obra.id, o.tareaId, o.contratista);
    esProblema(
      await api.abrir(o.obra.id, {
        tipo: 'BLOQUEO_TAREA',
        tareaId: o.tareaId,
      }),
      409,
      'TRANSICION_INVALIDA',
    );
    expect(await api.bloqueos(o.tareaId)).toHaveLength(1);
  });

  it('reabrir un bloqueo resuelto vuelve a bloquear la tarea con una fila nueva (CA-4.3)', async () => {
    const o = await api.obraEnCurso();
    const i = await api.bloqueo(o.obra.id, o.tareaId, o.contratista);
    expect((await api.asignar(i.id, arq.usuarioId)).status).toBe(200);
    expect((await api.resolver(i.id, arq)).status).toBe(200);
    expect((await api.tarea(o.tareaId)).estado).toBe('EN_CURSO');

    const r = await api.reabrir(i.id, arq, { motivo: 'Se volvió a cortar' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.estado).toBe('EN_GESTION');
    expect((await api.tarea(o.tareaId)).estado).toBe('BLOQUEADA');
    const filas = await api.bloqueos(o.tareaId);
    expect(filas).toHaveLength(2);
    expect(filas.map((f) => f.incidenciaId)).toEqual([i.id, i.id]);
    expect(filas[0].desbloqueadaEn).not.toBeNull();
    expect(filas[1].desbloqueadaEn).toBeNull();
    await esperarA(
      async () =>
        (await api.eventos('tareas.bloqueada')).filter(
          (e) => e.tareaId === o.tareaId,
        ).length === 2,
    );
  });

  it('reabrir con la tarea ya En revisión o la obra suspendida: 409 y la incidencia sigue Resuelta (H7)', async () => {
    const o = await api.obraEnCurso();
    const i = await api.bloqueo(o.obra.id, o.tareaId, o.contratista);
    expect((await api.asignar(i.id, arq.usuarioId)).status).toBe(200);
    expect((await api.resolver(i.id, arq)).status).toBe(200);

    await ctx.prisma.tarea.update({
      where: { id: o.tareaId },
      data: { estado: 'EN_REVISION' },
    });
    esProblema(await api.reabrir(i.id), 409, 'TRANSICION_INVALIDA');
    expect((await api.vista(i.id)).estado).toBe('RESUELTA');

    await ctx.prisma.tarea.update({
      where: { id: o.tareaId },
      data: { estado: 'EN_CURSO' },
    });
    await api.forzarEstado(o.obra.id, 'SUSPENDIDA');
    esProblema(await api.reabrir(i.id), 409, 'TRANSICION_INVALIDA');
    expect((await api.vista(i.id)).estado).toBe('RESUELTA');
    expect(await api.bloqueos(o.tareaId)).toHaveLength(1);
  });

  it('si la tarea se reasignó, resolver no falla y la tarea queda como estaba (H6)', async () => {
    const o = await api.obraEnCurso();
    const i = await api.bloqueo(o.obra.id, o.tareaId, o.contratista);
    expect((await api.asignar(i.id, adm.usuarioId)).status).toBe(200);
    const nuevo = await sesionComo(ctx, 'CONTRATISTA');
    const re = await api.tareas.accion(o.tareaId, 'reasignar', arq, {
      contratistaId: nuevo.usuarioId,
      motivo: 'Cambio de contratista',
    });
    expect(re.status, JSON.stringify(re.body)).toBe(200);
    expect((await api.tarea(o.tareaId)).estado).toBe('ASIGNADA');
    const r = await api.resolver(i.id, adm);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.estado).toBe('RESUELTA');
    expect((await api.tarea(o.tareaId)).estado).toBe('ASIGNADA');
    expect(await api.bloqueos(o.tareaId)).toHaveLength(1);
  });

  it('si la obra se canceló, resolver no falla y la tarea sigue Cancelada (H6, H9)', async () => {
    const o = await api.obraEnCurso();
    const i = await api.bloqueo(o.obra.id, o.tareaId, o.contratista);
    expect((await api.asignar(i.id, adm.usuarioId)).status).toBe(200);
    await api.forzarEstado(o.obra.id, 'CANCELADA');
    expect(await api.cancelarTareas(o.obra.id)).toBe(1);
    expect((await api.tarea(o.tareaId)).estado).toBe('CANCELADA');
    const r = await api.resolver(i.id, adm);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await api.tarea(o.tareaId)).estado).toBe('CANCELADA');
  });

  it('si la obra ya no admite desbloquear (Finalizada), resolver no falla: cierra el bloqueo y la tarea queda como estaba (T016 R4)', async () => {
    const o = await api.obraEnCurso();
    const i = await api.bloqueo(o.obra.id, o.tareaId, o.contratista);
    expect((await api.asignar(i.id, adm.usuarioId)).status).toBe(200);
    await api.forzarEstado(o.obra.id, 'FINALIZADA');
    const r = await api.resolver(i.id, adm, { comentario: 'Ya no hace falta' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.estado).toBe('RESUELTA');
    expect((await api.tarea(o.tareaId)).estado).toBe('BLOQUEADA');
    const [b] = await api.bloqueos(o.tareaId);
    expect(b).toMatchObject({
      desbloqueadaPor: adm.usuarioId,
      comentarioDesbloqueo: 'Ya no hace falta',
    });
    expect(b.desbloqueadaEn).not.toBeNull();
    expect(
      (await api.auditoria(i.id)).find(
        (a) => a.accion === 'INCIDENCIA_RESUELTA',
      )?.detalle,
    ).toMatchObject({ desbloqueada: false });
  });

  it('el detalle de la tarea dice si quien lo pide puede ver la incidencia del bloqueo (T016 R6)', async () => {
    const bloqueoDe = async (tareaId: string, s: Sesion) => {
      const r = await api.get(`/tareas/${tareaId}`, s);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body.bloqueo as {
        incidenciaId: string | null;
        incidenciaVisible: boolean;
      };
    };
    // La abre el contratista: la ve.
    const o = await api.obraEnCurso();
    const i = await api.bloqueo(o.obra.id, o.tareaId, o.contratista);
    expect(await bloqueoDe(o.tareaId, o.contratista)).toMatchObject({
      incidenciaId: i.id,
      incidenciaVisible: true,
    });
    // La abre la Arquitecta y la asigna a Administración: el contratista no la ve.
    const p = await api.obraEnCurso();
    const j = await api.bloqueo(p.obra.id, p.tareaId, arq);
    expect((await api.asignar(j.id, adm.usuarioId)).status).toBe(200);
    expect(await bloqueoDe(p.tareaId, p.contratista)).toMatchObject({
      incidenciaId: j.id,
      incidenciaVisible: false,
    });
    expect((await bloqueoDe(p.tareaId, arq)).incidenciaVisible).toBe(true);
    // Si se la asignan, sí.
    expect((await api.asignar(j.id, p.contratista.usuarioId)).status).toBe(200);
    expect((await bloqueoDe(p.tareaId, p.contratista)).incidenciaVisible).toBe(
      true,
    );
  });

  it('resolver mientras se reasigna la tarea: sin deadlock y estado coherente (plan §10)', async () => {
    const o = await api.obraEnCurso();
    const i = await api.bloqueo(o.obra.id, o.tareaId, o.contratista);
    expect((await api.asignar(i.id, adm.usuarioId)).status).toBe(200);
    const fotoIds = await api.fotos(o.obra.id, adm);
    const nuevo = await sesionComo(ctx, 'CONTRATISTA');
    const v = await api.version(i.id);
    const tv = await api.tareas.version(o.tareaId);
    const [r, re] = await Promise.all([
      api.post(
        `/incidencias/${i.id}/resolver`,
        { version: v, comentario: 'Listo', fotoIds },
        adm,
      ),
      api.post(
        `/tareas/${o.tareaId}/reasignar`,
        {
          version: tv,
          contratistaId: nuevo.usuarioId,
          motivo: 'Cambio de contratista',
        },
        arq,
      ),
    ]);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(re.status, JSON.stringify(re.body)).toBe(200);
    expect((await api.tarea(o.tareaId)).estado).toBe('ASIGNADA');
    const [b] = await api.bloqueos(o.tareaId);
    expect(b.desbloqueadaEn).not.toBeNull();
    expect((await api.vista(i.id)).estado).toBe('RESUELTA');
  });
});

describe('Sin bloqueo manual (regla 4)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiIncidencias>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiIncidencias(ctx, arq, await sesionComo(ctx, 'ADMINISTRACION'));
  });
  afterAll(() => ctx?.cerrar());

  it('POST /tareas/:id/bloquear y /desbloquear dan 404 y la tarea no cambia', async () => {
    const o = await api.obraEnCurso();
    for (const s of [o.contratista, arq])
      expect((await api.bloquearManual(o.tareaId, s)).status).toBe(404);
    expect((await api.tarea(o.tareaId)).estado).toBe('EN_CURSO');

    // Una tarea bloqueada por incidencia tampoco se desbloquea a mano.
    await api.bloqueo(o.obra.id, o.tareaId, o.contratista);
    for (const s of [o.contratista, arq])
      expect((await api.desbloquearManual(o.tareaId, s)).status).toBe(404);
    expect((await api.tarea(o.tareaId)).estado).toBe('BLOQUEADA');
    expect(await api.bloqueos(o.tareaId)).toHaveLength(1);
  });
});
