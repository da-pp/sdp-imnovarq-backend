// Spec 007, T011: respuesta del contratista (RF-3) e inicio (RF-4).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiIncidencias } from './apoyo/incidencias.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTareas } from './apoyo/tareas.js';
import { BarridoTareas } from '../../src/modules/tareas/avisos/trabajos.js';

describe('Respuesta del contratista (RF-3)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiTareas>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiTareas(ctx, arq, await sesionComo(ctx, 'ADMINISTRACION'));
  });
  afterAll(() => ctx?.cerrar());

  it('ve el detalle con dirección, horarios y monto, sin precios; la carpeta se abre al aceptar (CA-3.1, CA-3.5)', async () => {
    const { obra, tareaId, contratista } = await api.obraAsignada();
    const d = await api.get(`/tareas/${tareaId}`, contratista);
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(d.body).toMatchObject({
      estado: 'ASIGNADA',
      montoContratista: '600.00',
      direccion: expect.any(String),
      horariosPermitidos: expect.any(Array),
      asignacion: expect.objectContaining({ respuesta: null }),
    });
    expect(d.body.alcance[0]).toEqual({
      itemId: expect.any(String),
      descripcion: expect.any(String),
      unidad: expect.any(String),
      cantidad: '10',
    });
    const texto = JSON.stringify(d.body);
    expect(texto).not.toMatch(/precio|costo/i);
    expect(d.body.historialAsignaciones).toBeUndefined();

    esProblema(
      await api.get(`/obras/${obra.id}`, contratista),
      404,
      'NO_ENCONTRADO',
    );
    const mias = await api.get('/mis-tareas', contratista);
    expect(mias.body.map((t: { id: string }) => t.id)).toEqual([tareaId]);

    const a = await api.accion(tareaId, 'aceptar', contratista, {
      pedidos: [
        {
          material: 'Cemento',
          cantidad: '5',
          unidad: 'bolsas',
          fechaNecesaria: '2027-01-04',
        },
      ],
    });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body.estado).toBe('ACEPTADA');
    expect((await api.get(`/obras/${obra.id}`, contratista)).status).toBe(200);
    const despues = await api.get(`/tareas/${tareaId}`, contratista);
    expect(despues.body.asignacion).toMatchObject({
      respuesta: 'ACEPTADA',
      sinMateriales: false,
      pedidos: [
        expect.objectContaining({
          material: 'Cemento',
          cantidad: '5',
          fechaNecesaria: '2027-01-04',
        }),
      ],
    });
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(arq.email, 'TAREA_ACEPTADA').length > 0,
    );
  });

  it('aceptar sin pedidos ni "no necesito" → 400 VALIDACION; versión vieja → TAREA_MODIFICADA (CA-3.2)', async () => {
    const { tareaId, contratista } = await api.obraAsignada();
    const v = await api.version(tareaId);
    esProblema(
      await api.post(`/tareas/${tareaId}/aceptar`, { version: v }, contratista),
      400,
      'VALIDACION',
    );
    esProblema(
      await api.post(
        `/tareas/${tareaId}/aceptar`,
        { version: v, pedidos: [] },
        contratista,
      ),
      400,
      'VALIDACION',
    );
    esProblema(
      await api.post(
        `/tareas/${tareaId}/aceptar`,
        { version: v - 1, sinMateriales: true },
        contratista,
      ),
      409,
      'TAREA_MODIFICADA',
    );
    const ok = await api.accion(tareaId, 'aceptar', contratista, {
      sinMateriales: true,
    });
    expect(ok.status).toBe(200);
    // Aceptar dos veces es una transición inválida.
    esProblema(
      await api.accion(tareaId, 'aceptar', contratista, {
        sinMateriales: true,
      }),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('rechazar con motivo avisa a la Arquitecta; otro contratista no la ve (CA-3.3)', async () => {
    const { tareaId, contratista } = await api.obraAsignada();
    const otro = await sesionComo(ctx, 'CONTRATISTA');
    esProblema(
      await api.accion(tareaId, 'rechazar', otro, {
        motivo: 'No me corresponde',
      }),
      404,
      'NO_ENCONTRADO',
    );
    const r = await api.accion(tareaId, 'rechazar', contratista, {
      motivo: 'Tengo otra obra esa semana',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.estado).toBe('RECHAZADA');
    const m = await esperarA(async () =>
      ctx.dobles.notificador.de(arq.email, 'TAREA_RECHAZADA').at(-1),
    );
    expect(m.datos.motivo).toBe('Tengo otra obra esa semana');
    // La Arquitecta puede reenviarla al mismo, como una asignación nueva (plan S3).
    const re = await api.accion(tareaId, 'reasignar', arq, {
      contratistaId: contratista.usuarioId,
      motivo: 'Hablado por teléfono',
    });
    expect(re.status, JSON.stringify(re.body)).toBe(200);
    expect(re.body.estado).toBe('ASIGNADA');
    expect(await ctx.prisma.asignacionTarea.count({ where: { tareaId } })).toBe(
      2,
    );
  });

  it('iniciar exige la obra en curso y registra el inicio real (CA-4.1, CA-4.2)', async () => {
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
    const r = await api.accion(tareaId, 'iniciar', contratista);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.estado).toBe('EN_CURSO');
    const t = await ctx.prisma.tarea.findUniqueOrThrow({
      where: { id: tareaId },
    });
    expect(t.inicioReal).not.toBeNull();
    // La Arquitecta no inicia por el contratista.
    esProblema(await api.accion(tareaId, 'iniciar', arq), 403, 'SIN_PERMISO');
  });

  it('bloquear y desbloquear por incidencia: el contratista bloquea su tarea en curso, el responsable la destraba al resolver (CA-8.4, 015 CA-4.1 y CA-4.2)', async () => {
    const inc = apiIncidencias(
      ctx,
      arq,
      await sesionComo(ctx, 'ADMINISTRACION'),
    );
    const { obra, tareaId, contratista } = await api.obraAceptada();
    const bloquear = () =>
      inc.abrir(
        obra.id,
        { tipo: 'BLOQUEO_TAREA', tareaId, descripcion: 'Falta material' },
        contratista,
      );
    esProblema(await bloquear(), 409, 'TRANSICION_INVALIDA');
    await ctx.prisma.obra.update({
      where: { id: obra.id },
      data: { estado: 'EN_CURSO' },
    });
    await api.accion(tareaId, 'iniciar', contratista);
    const b = await bloquear();
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    const estado = async () =>
      (await ctx.prisma.tarea.findUniqueOrThrow({ where: { id: tareaId } }))
        .estado;
    expect(await estado()).toBe('BLOQUEADA');
    // Quien la abrió no la resuelve: la Arquitecta se la asigna (015 CA-3.2).
    esProblema(await inc.resolver(b.body.id, contratista), 403, 'SIN_PERMISO');
    expect((await inc.asignar(b.body.id, arq.usuarioId)).status).toBe(200);
    const d = await inc.resolver(b.body.id, arq, { comentario: 'Llegó' });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(await estado()).toBe('EN_CURSO');
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(contratista.email, 'TAREA_DESBLOQUEADA')
          .length > 0,
    );
    const bloqueo = await ctx.prisma.bloqueoTarea.findFirstOrThrow({
      where: { tareaId },
    });
    expect(bloqueo.desbloqueadaEn).not.toBeNull();
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: {
          entidadId: tareaId,
          accion: { in: ['TAREA_BLOQUEADA', 'TAREA_DESBLOQUEADA'] },
        },
      }),
    ).toBe(2);
  });

  it('Administración ve solo aprobadas, sin alcance ni dirección', async () => {
    const { tareaId } = await api.obraAceptada();
    const adm = await sesionComo(ctx, 'ADMINISTRACION');
    esProblema(await api.get(`/tareas/${tareaId}`, adm), 404, 'NO_ENCONTRADO');
    await ctx.prisma.tarea.update({
      where: { id: tareaId },
      data: { estado: 'APROBADA' },
    });
    const d = await api.get(`/tareas/${tareaId}`, adm);
    expect(d.status).toBe(200);
    expect(d.body.montoContratista).toBe('600.00');
    expect(d.body.alcance).toBeUndefined();
    expect(d.body.direccion).toBeUndefined();
  });

  it('recordatorio a las 24 h, una sola vez; la reasignación vuelve a contar (CA-3.4)', async () => {
    const { tareaId, contratista } = await api.obraAsignada();
    const barrido = ctx.app.get(BarridoTareas, { strict: false });
    const recordatorios = (email: string) =>
      ctx.dobles.notificador.de(email, 'TAREA_RECORDATORIO').length;
    let corrido = 0;
    const avanzar = (ms: number) => {
      ctx.dobles.reloj.avanzar(ms);
      corrido += ms;
    };
    try {
      avanzar(24 * 3_600_000 - 60_000);
      await barrido.recordatorios();
      expect(recordatorios(contratista.email)).toBe(0);
      avanzar(120_000);
      await barrido.recordatorios();
      expect(recordatorios(contratista.email)).toBe(1);
      expect(
        ctx.dobles.notificador.de(arq.email, 'TAREA_SIN_RESPUESTA').length,
      ).toBeGreaterThan(0);
      await barrido.recordatorios();
      expect(recordatorios(contratista.email)).toBe(1);

      const nuevo = await sesionComo(ctx, 'CONTRATISTA');
      const r = await api.accion(tareaId, 'reasignar', arq, {
        contratistaId: nuevo.usuarioId,
        motivo: 'No respondió',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      await barrido.recordatorios();
      expect(recordatorios(nuevo.email)).toBe(0);
      avanzar(24 * 3_600_000 + 60_000);
      await barrido.recordatorios();
      expect(recordatorios(nuevo.email)).toBe(1);
    } finally {
      ctx.dobles.reloj.avanzar(-corrido);
    }
  });
});
