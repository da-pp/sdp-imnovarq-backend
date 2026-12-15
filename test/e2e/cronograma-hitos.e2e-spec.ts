// Spec 006, T014: hitos del cronograma ligados a cuotas (RF-9).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
  esperarA,
} from './apoyo/app-de-prueba.js';
import { apiCronograma, type Gantt, tarea } from './apoyo/cronograma.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { Disparadores } from '../../src/modules/cobros/disparadores/disparadores.service.js';

const API = '/api/v1';

describe('Hitos y cuotas (RF-9)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiCronograma>;

  const aprobar = (obraId: string, hitoId: string) =>
    ctx
      .http()
      .post(`${API}/obras/${obraId}/cronograma/hitos/${hitoId}/aprobar`)
      .set(arq.auth);

  /** Obra de tres tareas en curso, con una cuota de hito del cronograma programada. */
  async function conCuotaDeHito() {
    const o = await api.obraConTres();
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: { estado: 'EN_CURSO' },
    });
    const cuota = await ctx.prisma.cuota.create({
      data: {
        presupuestoId: o.presupuesto.id,
        obraId: o.obra.id,
        numero: 2,
        concepto: 'Fin de demolición',
        monto: '500.00',
        moneda: 'ARS',
        disparadorTipo: 'HITO_CRONOGRAMA',
        disparadorValor: { hito: 'Fin de demolición' },
      },
    });
    return { ...o, cuota };
  }

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCronograma(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  it('solo se vincula una cuota de hito del cronograma de la obra, una por hito (CA-9.1)', async () => {
    const { obra, ids, cuota, etapaId, presupuesto } = await conCuotaDeHito();
    const sena = await ctx.prisma.cuota.findFirstOrThrow({
      where: { presupuestoId: presupuesto.id, esSena: true },
    });
    esProblema(
      await api.lote(obra.id, [
        {
          tipo: 'marcarHito',
          tareaId: ids.a,
          nombre: 'Seña',
          cuotaId: sena.id,
        },
      ]),
      422,
      'CUOTA_NO_VINCULABLE',
    );
    const g = await api.aplicar(obra.id, [
      {
        tipo: 'marcarHito',
        tareaId: ids.a,
        nombre: 'Fin de demolición',
        cuotaId: cuota.id,
      },
    ]);
    expect(tarea(g, ids.a)).toMatchObject({
      hito: {
        nombre: 'Fin de demolición',
        cuotaId: cuota.id,
        aprobadoEn: null,
      },
    });
    esProblema(
      await api.lote(obra.id, [
        { tipo: 'marcarHito', etapaId, nombre: 'Otra', cuotaId: cuota.id },
      ]),
      422,
      'CUOTA_NO_VINCULABLE',
    );
    // Quitar el hito y volver a marcarlo en la etapa.
    const hitoId = (tarea(g, ids.a) as unknown as { hito: { id: string } }).hito
      .id;
    const g2 = await api.aplicar(obra.id, [
      { tipo: 'quitarHito', hitoId },
      {
        tipo: 'marcarHito',
        etapaId,
        nombre: 'Fin de etapa',
        cuotaId: cuota.id,
      },
    ]);
    expect(
      (g2.etapas[0] as unknown as { hito: { cuotaId: string } }).hito.cuotaId,
    ).toBe(cuota.id);
  });

  it('aprobar el hito habilita su cuota, una sola vez (CA-9.2)', async () => {
    const { obra, ids, cuota } = await conCuotaDeHito();
    const hitoId = randomUUID();
    await api.aplicar(obra.id, [
      {
        tipo: 'marcarHito',
        id: hitoId,
        tareaId: ids.b,
        nombre: 'Fin de demolición',
        cuotaId: cuota.id,
      },
    ]);
    // 007 S12: el hito de una tarea se aprueba al aprobar la tarea; a mano,
    // solo si la tarea ya está aprobada (las aprobadas antes de la 007).
    esProblema(await aprobar(obra.id, hitoId), 409, 'TRANSICION_INVALIDA');
    await ctx.prisma.tarea.update({
      where: { id: ids.b },
      data: { estado: 'APROBADA' },
    });
    const r = await aprobar(obra.id, hitoId);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.aprobadoEn).toBeTruthy();
    await esperarA(
      async () =>
        (await ctx.prisma.cuota.findUniqueOrThrow({ where: { id: cuota.id } }))
          .estado === 'HABILITADA',
    );
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: { accion: 'HITO_APROBADO', entidadId: hitoId },
      }),
    ).toBe(1);
    esProblema(await aprobar(obra.id, hitoId), 409, 'HITO_YA_APROBADO');
    // Aprobado, no se cambia, no se quita ni se borra con su tarea.
    esProblema(
      await api.lote(obra.id, [{ tipo: 'quitarHito', hitoId }]),
      409,
      'HITO_YA_APROBADO',
    );
    // 007: una tarea aprobada no se elimina (estados.md), antes que por su hito.
    esProblema(
      await api.lote(obra.id, [{ tipo: 'eliminar', tareaId: ids.b }]),
      409,
      'TRANSICION_INVALIDA',
    );
    expect(await ctx.prisma.hito.count({ where: { id: hitoId } })).toBe(1);
  });

  it('el barrido de respaldo habilita las cuotas de hitos ya aprobados (004 CA-6.1)', async () => {
    const { obra, ids, cuota, presupuesto } = await conCuotaDeHito();
    const hitoId = randomUUID();
    await api.aplicar(obra.id, [
      {
        tipo: 'marcarHito',
        id: hitoId,
        tareaId: ids.a,
        nombre: 'Hito',
        cuotaId: cuota.id,
      },
    ]);
    // Aprobado sin evento (por ejemplo, el consumidor estaba caído).
    await ctx.prisma.hito.update({
      where: { id: hitoId },
      data: { aprobadoEn: new Date() },
    });
    await ctx.app
      .get(Disparadores)
      .barrer(new Date(), { presupuestoIds: [presupuesto.id] });
    expect(
      (await ctx.prisma.cuota.findUniqueOrThrow({ where: { id: cuota.id } }))
        .estado,
    ).toBe('HABILITADA');
  });

  it('la obra pendiente no aprueba hitos', async () => {
    const { obra, ids } = await api.obraConTres();
    const hitoId = randomUUID();
    await api.aplicar(obra.id, [
      { tipo: 'marcarHito', id: hitoId, tareaId: ids.a, nombre: 'Hito' },
    ]);
    esProblema(await aprobar(obra.id, hitoId), 409, 'TRANSICION_INVALIDA');
  });

  it('Administración ve los hitos de cobro con fecha prevista y monto (CA-9.3)', async () => {
    const { obra, ids, cuota } = await conCuotaDeHito();
    const g = await api.aplicar(obra.id, [
      {
        tipo: 'marcarHito',
        tareaId: ids.b,
        nombre: 'Fin de demolición',
        cuotaId: cuota.id,
      },
    ]);
    const r = await ctx
      .http()
      .get(`${API}/obras/${obra.id}/cronograma/hitos-cobro`)
      .set(adm.auth);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual([
      expect.objectContaining({
        cuotaId: cuota.id,
        monto: '500.00',
        estado: 'PROGRAMADA',
        hito: expect.objectContaining({ nombre: 'Fin de demolición' }),
        fechaPrevista: tarea(g as Gantt, ids.b).fin,
      }),
    ]);
  });
});
