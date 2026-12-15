// Spec 007, T016 y T029: avance e integración con 001, 004, 005 y 006 (RF-11, CA-3.5).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTareas } from './apoyo/tareas.js';
import {
  TAREAS_ASIGNADAS,
  type TareasAsignadasPort,
} from '../../src/modules/obras/puertos/puertos.js';

const API = '/api/v1';

describe('Avance e integración (RF-11)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let sis: Sesion;
  let api: ReturnType<typeof apiTareas>;

  beforeAll(async () => {
    // TAREAS_ABIERTAS real (la 007 lo implementa), no el doble.
    ctx = await crearAppDePrueba({ reales: ['tareasAbiertas'] });
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    sis = await sesionComo(ctx, 'SISTEMA');
    api = apiTareas(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  /** El % de avance como lo ve cada spec: 005 (lista y carpeta) y 004 (ejecutado). */
  async function avances(obraId: string, presupuestoId: string) {
    const lista = await api.get('/obras');
    const carpeta = await api.get(`/obras/${obraId}`);
    const cobros = await api.get(
      `/presupuestos/${presupuestoId}/ejecutado-vs-pagado`,
    );
    for (const r of [lista, carpeta, cobros])
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    return {
      lista: (lista.body as { id: string; avancePct: string | null }[]).find(
        (o) => o.id === obraId,
      )?.avancePct,
      carpeta: carpeta.body.resumen.avancePct as string | null,
      ejecutado: cobros.body.ejecutadoPct as string | null,
    };
  }

  it('aprobar mueve el mismo % en 004 y 005; el Gantt muestra el estado y las fechas reales (CA-11.1, CA-11.2)', async () => {
    const o = await api.obraEnRevision();
    // Con duración, el plan tiene fin: hay desvío real que medir.
    await api.aplicar(o.obra.id, [
      { tipo: 'duracion', tareaId: o.tareaId, horas: '8' },
    ]);
    const antes = await avances(o.obra.id, o.presupuesto.id);
    expect(antes).toEqual({
      lista: '0.00',
      carpeta: '0.00',
      ejecutado: '0.00',
    });

    const r = await api.accion(o.tareaId, 'aprobar', arq, {
      publicar: [],
      calificacion: api.calificacion,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);

    const despues = await avances(o.obra.id, o.presupuesto.id);
    expect(despues.lista).not.toBe('0.00');
    expect(despues.carpeta).toBe(despues.lista);
    expect(despues.ejecutado).toBe(despues.lista);

    const g = await api.ver(o.obra.id);
    const t = (
      g.body.tareas as {
        id: string;
        estado: string;
        inicioReal: string | null;
        aprobadaEn: string | null;
        desvioRealDias: number | null;
      }[]
    ).find((x) => x.id === o.tareaId);
    expect(t).toMatchObject({ estado: 'APROBADA' });
    expect(t?.inicioReal).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(t?.aprobadaEn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(typeof t?.desvioRealDias, JSON.stringify(t)).toBe('number');
  });

  it('la obra solo puede iniciar con todas las tareas aceptadas (005 CA-5.1)', async () => {
    const puerto = ctx.app.get<TareasAsignadasPort>(TAREAS_ASIGNADAS);
    const o = await api.obraAsignada();
    expect(await puerto.todasAsignadasYAceptadas(o.obra.id)).toBe(false);
    const r = await api.accion(o.tareaId, 'aceptar', o.contratista, {
      sinMateriales: true,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // Las demás tareas de la obra (si hay) también tienen que estar aceptadas.
    const otras = await ctx.prisma.tarea.count({
      where: { obraId: o.obra.id, id: { not: o.tareaId } },
    });
    expect(await puerto.todasAsignadasYAceptadas(o.obra.id)).toBe(otras === 0);
  });

  it('no se da de baja a un contratista con tareas abiertas (001 CA-6.3)', async () => {
    const o = await api.obraAceptada();
    const r = await ctx
      .http()
      .post(`${API}/usuarios/${o.contratista.usuarioId}/baja`)
      .set(sis.auth);
    esProblema(r, 409, 'CONTRATISTA_CON_TAREAS');
    expect(r.body.tareas).toEqual([
      expect.objectContaining({ id: o.tareaId, estado: 'ACEPTADA' }),
    ]);
  });

  it('cancelar la obra pasa las tareas abiertas a Cancelada y deja las aprobadas (estados.md, 005 RF-8)', async () => {
    const o = await api.obraAceptada();
    const aprobada = await ctx.prisma.tarea.findFirst({
      where: { obraId: o.obra.id, id: { not: o.tareaId } },
    });
    if (aprobada)
      await ctx.prisma.tarea.update({
        where: { id: aprobada.id },
        data: { estado: 'APROBADA' },
      });
    const obra = await ctx.prisma.obra.findUniqueOrThrow({
      where: { id: o.obra.id },
    });
    const r = await api.post(`/obras/${o.obra.id}/cancelar`, {
      version: obra.version,
      motivo: 'Se cae la obra',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);

    const t = await esperarA(async () => {
      const x = await ctx.prisma.tarea.findUniqueOrThrow({
        where: { id: o.tareaId },
      });
      return x.estado === 'CANCELADA' ? x : null;
    });
    const asignacion = await ctx.prisma.asignacionTarea.findUniqueOrThrow({
      where: { id: t.asignacionVigenteId! },
    });
    expect(asignacion.cerradaEn).not.toBeNull();
    if (aprobada)
      expect(
        (
          await ctx.prisma.tarea.findUniqueOrThrow({
            where: { id: aprobada.id },
          })
        ).estado,
      ).toBe('APROBADA');
    // El contratista queda libre: puede darse de baja.
    const baja = await ctx
      .http()
      .post(`${API}/usuarios/${o.contratista.usuarioId}/baja`)
      .set(sis.auth);
    expect(baja.status, JSON.stringify(baja.body)).toBe(200);
  });
});
