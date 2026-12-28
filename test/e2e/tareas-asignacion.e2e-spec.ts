// Spec 007, T010: envío de asignaciones, candidatos y reasignación (RF-2, RF-9).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTareas } from './apoyo/tareas.js';
import {
  HABILITACION_CONTRATISTA,
  type HabilitacionContratistaPort,
} from '../../src/modules/tareas/puertos/puertos.js';

describe('Asignación de tareas (RF-2)', () => {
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

  const tareaDb = (id: string) =>
    ctx.prisma.tarea.findUniqueOrThrow({ where: { id } });

  it('el previsto es un borrador: no notifica ni le abre la tarea (CA-2.0)', async () => {
    const { tareaId, contratista } = await api.obraConPrevisto();
    expect((await tareaDb(tareaId)).estado).toBe('PLANIFICADA');
    esProblema(
      await api.get(`/tareas/${tareaId}/planos`, contratista),
      404,
      'NO_ENCONTRADO',
    );
    expect(
      ctx.dobles.notificador.de(contratista.email, 'TAREA_ASIGNADA'),
    ).toHaveLength(0);
  });

  it('enviar todas: pasa a Asignada, audita y manda un email por contratista (CA-2.3)', async () => {
    const { obra, tareaId, contratista, gantt } = await api.obraConPrevisto();
    // Una segunda tarea del mismo contratista: un solo email con las dos.
    const etapaId = gantt.etapas[0].id;
    const otra = crypto.randomUUID();
    await api.aplicar(obra.id, [
      {
        tipo: 'crear',
        id: otra,
        titulo: 'Retiro de escombros',
        etapaId,
        horas: '4',
      },
      {
        tipo: 'contratista',
        tareaId: otra,
        contratistaId: contratista.usuarioId,
      },
    ]);
    const r = await api.enviar(obra.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(
      r.body.enviadas.map((e: { tareaId: string }) => e.tareaId).sort(),
    ).toEqual([tareaId, otra].sort());
    expect(r.body.noEnviadas).toEqual([]);
    // Desde la 010 la habilitación se verifica siempre.
    expect(r.body.habilitacionVerificada).toBe(true);
    const t = await tareaDb(tareaId);
    expect(t.estado).toBe('ASIGNADA');
    expect(t.asignacionVigenteId).not.toBeNull();
    expect(
      await ctx.prisma.cambioEstadoTarea.findFirst({
        where: { tareaId, de: 'PLANIFICADA', a: 'ASIGNADA' },
      }),
    ).not.toBeNull();
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: { accion: 'TAREA_ASIGNACION_ENVIADA', entidadId: tareaId },
      }),
    ).toBe(1);
    const mails = await esperarA(async () => {
      const m = ctx.dobles.notificador.de(contratista.email, 'TAREA_ASIGNADA');
      return m.length ? m : null;
    });
    expect(mails).toHaveLength(1);
    expect((mails[0].datos.tareas as unknown[]).length).toBe(2);
    // Reenviar no duplica: ya no quedan Planificada con previsto.
    const otraVez = await api.enviar(obra.id);
    expect(otraVez.body.enviadas).toEqual([]);
  });

  it('envío parcial: sin previsto o ya enviada quedan con su motivo', async () => {
    const { obra, tareaId, gantt } = await api.obraConPrevisto();
    const sin = crypto.randomUUID();
    await api.aplicar(obra.id, [
      {
        tipo: 'crear',
        id: sin,
        titulo: 'Sin contratista',
        etapaId: gantt.etapas[0].id,
        horas: '4',
      },
    ]);
    const r = await api.enviar(obra.id, { tareaIds: [tareaId, sin] });
    expect(r.body.enviadas.map((e: { tareaId: string }) => e.tareaId)).toEqual([
      tareaId,
    ]);
    expect(r.body.noEnviadas).toEqual([
      { tareaId: sin, motivo: 'SIN_CONTRATISTA' },
    ]);
    const de = await api.enviar(obra.id, { tareaIds: [tareaId] });
    expect(de.body.noEnviadas).toEqual([{ tareaId, motivo: 'YA_ENVIADA' }]);
  });

  it('no se envía a quien choca con otra obra ni a quien no está habilitado (CA-2.2)', async () => {
    // Las dos obras arrancan el mismo lunes con las mismas tareas.
    const uno = await api.obraConTres();
    const dos = await api.obraConTres();
    const c = await sesionComo(ctx, 'CONTRATISTA');
    await api.aplicar(uno.obra.id, [
      { tipo: 'contratista', tareaId: uno.ids.a, contratistaId: c.usuarioId },
    ]);
    const tareaB = dos.ids.a;
    // El previsto de la otra obra se carga directo: el lote ya lo habría rechazado.
    await ctx.prisma.tarea.update({
      where: { id: tareaB },
      data: { contratistaPrevistoId: c.usuarioId },
    });
    const r = await api.enviar(dos.obra.id);
    expect(r.body.enviadas).toEqual([]);
    expect(r.body.noEnviadas).toEqual([
      expect.objectContaining({
        tareaId: tareaB,
        motivo: 'CONFLICTO_CONTRATISTA',
      }),
    ]);
    expect(r.body.noEnviadas[0].detalle.conflictos[0]).toMatchObject({
      obraId: uno.obra.id,
    });
    expect((await tareaDb(tareaB)).estado).toBe('PLANIFICADA');

    const a = await api.obraConPrevisto();
    const hab = ctx.app.get<HabilitacionContratistaPort>(
      HABILITACION_CONTRATISTA,
      {
        strict: false,
      },
    );
    const espia = vi.spyOn(hab, 'habilitado').mockResolvedValue({
      ok: false,
      verificado: true,
      motivo: 'ART_VENCIDA',
      motivos: ['ART_VENCIDA'],
    });
    try {
      const s = await api.enviar(a.obra.id);
      expect(s.body.noEnviadas).toEqual([
        {
          tareaId: a.tareaId,
          motivo: 'CONTRATISTA_NO_HABILITADO',
          detalle: { motivo: 'ART_VENCIDA', motivos: ['ART_VENCIDA'] },
        },
      ]);
    } finally {
      espia.mockRestore();
    }
  });

  it('solo la Arquitecta envía; con la obra cancelada, no', async () => {
    const { obra, contratista } = await api.obraConPrevisto();
    // El contratista todavía no ve la obra (no tiene tareas enviadas).
    esProblema(
      await api.enviar(obra.id, {}, contratista),
      404,
      'NO_ENCONTRADO',
    );
    await ctx.prisma.obra.update({
      where: { id: obra.id },
      data: { estado: 'CANCELADA' },
    });
    esProblema(await api.enviar(obra.id), 409, 'TRANSICION_INVALIDA');
  });

  it('candidatos con métricas, disponibilidad y habilitación verificada (CA-2.1, 010 CA-1.3)', async () => {
    const { tareaId, contratista } = await api.obraConPrevisto();
    const r = await api.get(`/tareas/${tareaId}/candidatos`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const yo = r.body.find(
      (c: { id: string }) => c.id === contratista.usuarioId,
    );
    expect(yo).toMatchObject({
      calificacion: null,
      pctCorrecciones: null,
      diasAtraso: 0,
      disponible: true,
      habilitado: true,
      habilitacionVerificada: true,
      motivo: null,
      previsto: true,
    });
    esProblema(
      await api.get(`/tareas/${tareaId}/candidatos`, adm),
      403,
      'SIN_PERMISO',
    );
  });
});

describe('Reasignación (RF-9)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiTareas>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiTareas(ctx, arq, await sesionComo(ctx, 'ADMINISTRACION'));
  });
  afterAll(() => ctx?.cerrar());

  it('cambiar el previsto de una tarea enviada pide reasignar; reasignar notifica a los dos (CA-2.4, CA-9.1, CA-9.2)', async () => {
    const { obra, tareaId, contratista } = await api.obraAceptada();
    const nuevo = await sesionComo(ctx, 'CONTRATISTA');
    esProblema(
      await api.lote(obra.id, [
        { tipo: 'contratista', tareaId, contratistaId: nuevo.usuarioId },
      ]),
      409,
      'REASIGNACION_REQUERIDA',
    );
    const anteriorAsignacion = (
      await ctx.prisma.tarea.findUniqueOrThrow({ where: { id: tareaId } })
    ).asignacionVigenteId;
    const r = await api.accion(tareaId, 'reasignar', arq, {
      contratistaId: nuevo.usuarioId,
      motivo: 'No puede esa semana',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({
      tareaId,
      estado: 'ASIGNADA',
      contratistaId: nuevo.usuarioId,
    });
    const vieja = await ctx.prisma.asignacionTarea.findUniqueOrThrow({
      where: { id: anteriorAsignacion! },
    });
    expect(vieja.cerradaEn).not.toBeNull();
    expect(vieja.motivoCierre).toBe('No puede esa semana');
    expect(vieja.respuesta).toBe('ACEPTADA');
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(nuevo.email, 'TAREA_REASIGNADA').length > 0,
    );
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(contratista.email, 'TAREA_RETIRADA').length >
        0,
    );
    // El anterior pierde el acceso; el nuevo la ve.
    esProblema(
      await api.get(`/tareas/${tareaId}/planos`, contratista),
      404,
      'NO_ENCONTRADO',
    );
    expect((await api.get(`/tareas/${tareaId}/planos`, nuevo)).status).toBe(
      200,
    );
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: { accion: 'TAREA_REASIGNADA', entidadId: tareaId },
      }),
    ).toBe(1);
  });

  it('versión vieja → TAREA_MODIFICADA; al mismo contratista solo después de un rechazo (plan S3)', async () => {
    const { tareaId, contratista } = await api.obraAsignada();
    esProblema(
      await api.post(`/tareas/${tareaId}/reasignar`, {
        version: 0,
        contratistaId: contratista.usuarioId,
        motivo: 'Otra vez',
      }),
      409,
      'TAREA_MODIFICADA',
    );
    esProblema(
      await api.accion(tareaId, 'reasignar', arq, {
        contratistaId: contratista.usuarioId,
        motivo: 'Otra vez',
      }),
      400,
      'VALIDACION',
    );
  });

  it('desde Aprobada no se reasigna', async () => {
    const { tareaId } = await api.obraAsignada();
    await ctx.prisma.tarea.update({
      where: { id: tareaId },
      data: { estado: 'APROBADA' },
    });
    const otro = await sesionComo(ctx, 'CONTRATISTA');
    esProblema(
      await api.accion(tareaId, 'reasignar', arq, {
        contratistaId: otro.usuarioId,
        motivo: 'Tarde',
      }),
      409,
      'TRANSICION_INVALIDA',
    );
  });
});
