// Spec 006, T009: la propuesta de cronograma al crearse la obra (RF-1, RF-8).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiCronograma, type Gantt } from './apoyo/cronograma.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { GeneracionCronograma } from '../../src/modules/cronograma/generacion/generacion.service.js';

const API = '/api/v1';

describe('Generación del cronograma (RF-1)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiCronograma>;

  const generar = (obraId: string, s: Sesion = arq) =>
    ctx.http().post(`${API}/obras/${obraId}/cronograma/generar`).set(s.auth);

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCronograma(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  it('la seña validada crea la obra con etapas, tareas por rubro y ambiente e ítems vinculados (CA-1.1)', async () => {
    const { obra, gantt, presupuesto } = await api.obraConCronograma();
    expect(gantt.etapas.map((e) => e.nombre)).toEqual(['Terminaciones']);
    expect(gantt.tareas).toHaveLength(1);
    const [t] = gantt.tareas;
    expect(t.titulo).toMatch(/^Rubro .+ – Baño$/);
    const items = await ctx.prisma.itemPresupuesto.findMany({
      where: { ambiente: { presupuestoId: presupuesto.id } },
    });
    expect(t.itemIds).toEqual(items.map((i) => i.id));
    // Sin rendimiento: sin duración ni fechas, y el cronograma no está armado (CA-1.2, CA-1.8).
    expect(t).toMatchObject({
      duracionHoras: null,
      inicio: null,
      modalidad: 'DIA_COMPLETO',
    });
    expect(gantt.armado).toBe(false);
    expect(gantt.inicioPrevisto > new Date().toISOString().slice(0, 10)).toBe(
      true,
    );
    expect(obra.estado).toBe('PENDIENTE_DE_INICIO');
  });

  it('es idempotente: un segundo obra.creada no duplica nada', async () => {
    const { obra } = await api.obraConCronograma();
    expect(await ctx.app.get(GeneracionCronograma).generar(obra.id)).toBe(
      false,
    );
    expect(await ctx.prisma.etapa.count({ where: { obraId: obra.id } })).toBe(
      1,
    );
    expect(await ctx.prisma.tarea.count({ where: { obraId: obra.id } })).toBe(
      1,
    );
  });

  it('genera a pedido para una obra sin cronograma, con Σ cantidad/rendimiento × 8 (CA-1.2)', async () => {
    const { obra, presupuesto } = await api.obraConCronograma();
    // Obra previa a la 006: sin cronograma y con rendimiento en el ítem.
    await ctx.prisma.tarea.deleteMany({ where: { obraId: obra.id } });
    await ctx.prisma.etapa.deleteMany({ where: { obraId: obra.id } });
    await ctx.prisma.cronograma.delete({ where: { obraId: obra.id } });
    await ctx.prisma.itemPresupuesto.updateMany({
      where: { ambiente: { presupuestoId: presupuesto.id } },
      data: { rendimiento: '4' },
    });
    const r = await generar(obra.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const g = r.body as Gantt;
    // 10 m² a 4 por jornada: 2,5 jornadas de 8 h.
    expect(g.tareas[0]).toMatchObject({
      duracionHoras: '20.00',
      inicio: g.inicioPrevisto,
    });
    expect(g.tareas[0].turnos.reduce((s, a) => s + a.horas, 0)).toBe(20);
    expect(g.armado).toBe(true);
    expect(g.fin).not.toBeNull();
    const o = await ctx.prisma.obra.findUniqueOrThrow({
      where: { id: obra.id },
    });
    expect(o.fechaFinEstimada?.toISOString().slice(0, 10)).toBe(g.fin);
    // La generación a pedido queda auditada (plan §3-IV).
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: { accion: 'CRONOGRAMA_GENERADO', entidadId: obra.id },
      }),
    ).toBe(1);

    esProblema(await generar(obra.id), 409, 'CRONOGRAMA_YA_GENERADO');
  });

  it('solo la Arquitecta lo genera', async () => {
    const { obra } = await api.obraConCronograma();
    const r = await generar(obra.id, adm);
    expect([403, 404]).toContain(r.status);
  });

  it('obra.creada se procesa sin descartes (N-023; obra.iniciada en cronograma-linea-base)', async () => {
    const { obra } = await api.obraConCronograma();
    const descartadas = await ctx.prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM nest_outbox.dead_letters WHERE payload->>'obraId' = $1`,
      obra.id,
    );
    expect(Number(descartadas[0].n)).toBe(0);
  });

  it('el cronograma armado es condición de inicio (CA-1.8, T022)', async () => {
    const { obra, gantt } = await api.obraConCronograma();
    const armado = async () =>
      (
        await ctx
          .http()
          .get(`${API}/obras/${obra.id}/condiciones-inicio`)
          .set(arq.auth)
      ).body.condiciones.find(
        (c: { codigo: string }) => c.codigo === 'CRONOGRAMA_ARMADO',
      ).cumplida as boolean;
    // La tarea generada no tiene duración.
    expect(await armado()).toBe(false);
    await api.aplicar(obra.id, [
      { tipo: 'duracion', tareaId: gantt.tareas[0].id, horas: '8' },
    ]);
    expect(await armado()).toBe(true);
  });

  it('el contratista previsto entra al equipo, sin abrirle la obra (T022)', async () => {
    const { obra, gantt } = await api.obraConCronograma();
    const contratista = await sesionComo(ctx, 'CONTRATISTA');
    await api.aplicar(obra.id, [
      {
        tipo: 'contratista',
        tareaId: gantt.tareas[0].id,
        contratistaId: contratista.usuarioId,
      },
    ]);
    const equipo = await ctx
      .http()
      .get(`${API}/obras/${obra.id}/equipo`)
      .set(arq.auth);
    expect(equipo.body.contratistas.map((c: { id: string }) => c.id)).toEqual([
      contratista.usuarioId,
    ]);
    const r = await ctx
      .http()
      .get(`${API}/obras/${obra.id}`)
      .set(contratista.auth);
    expect([403, 404]).toContain(r.status);
  });
});
