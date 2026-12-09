// Spec 006, T010: el lote de cambios del Gantt (RF-1, RF-3, RF-4, RF-6, RF-8).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiCronograma, type Gantt, LUNES, tarea } from './apoyo/cronograma.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Cambios del cronograma (RF-3, RF-6)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiCronograma>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCronograma(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  it('programa por dependencias y marca la ruta crítica (CA-3.1, CA-6.3)', async () => {
    const { ids, t, gantt, obra } = await api.obraConTres();
    expect(gantt.inicioPrevisto).toBe(LUNES);
    expect(t(ids.a)).toMatchObject({
      inicio: LUNES,
      fin: LUNES,
      desplazadaPor: null,
    });
    expect(t(ids.b)).toMatchObject({
      inicio: '2027-03-02',
      fin: '2027-03-02',
      desplazadaPor: 'DEPENDENCIA',
    });
    expect(t(ids.c)).toMatchObject({ inicio: LUNES, fin: LUNES });
    expect(gantt.rutaCritica).toEqual([ids.a, ids.b]);
    expect(gantt.fin).toBe('2027-03-02');
    expect(gantt.armado).toBe(true);
    const o = await ctx.prisma.obra.findUniqueOrThrow({
      where: { id: obra.id },
    });
    expect(o.fechaFinEstimada?.toISOString().slice(0, 10)).toBe('2027-03-02');
    // Ocupaciones por turno: 8 h de día completo son M y T del día.
    expect(
      await ctx.prisma.ocupacionTarea.count({ where: { tareaId: ids.a } }),
    ).toBe(2);
  });

  it('simular devuelve el resultado sin guardar (CA-6.2)', async () => {
    const { ids, obra } = await api.obraConTres();
    const r = await api.lote(
      obra.id,
      [{ tipo: 'duracion', tareaId: ids.a, horas: '16' }],
      { simular: true },
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(tarea(r.body as Gantt, ids.b).inicio).toBe('2027-03-03');
    const g = (await api.ver(obra.id)).body as Gantt;
    expect(tarea(g, ids.b).inicio).toBe('2027-03-02');
    expect(tarea(g, ids.a).duracionHoras).toBe('8.00');
  });

  it('rechaza un lote sobre una versión vieja', async () => {
    const { ids, obra, gantt } = await api.obraConTres();
    await api.aplicar(obra.id, [
      { tipo: 'ruidosa', tareaId: ids.c, ruidosa: true },
    ]);
    esProblema(
      await api.cambiar(obra.id, {
        version: gantt.version,
        cambios: [{ tipo: 'renombrar', tareaId: ids.c, titulo: 'Otra' }],
      }),
      409,
      'CRONOGRAMA_MODIFICADO',
    );
  });

  it('estirar y mover arrastran a las sucesoras (CA-1.3, CA-3.2)', async () => {
    const { ids, obra } = await api.obraConTres();
    let g = await api.aplicar(obra.id, [
      { tipo: 'duracion', tareaId: ids.a, horas: '16' },
    ]);
    expect(tarea(g, ids.a)).toMatchObject({
      fin: '2027-03-02',
      duracionHoras: '16.00',
    });
    expect(tarea(g, ids.b).inicio).toBe('2027-03-03');
    g = await api.aplicar(obra.id, [
      { tipo: 'mover', tareaId: ids.a, noAntesDe: '2027-03-04' },
    ]);
    expect(tarea(g, ids.a)).toMatchObject({
      inicio: '2027-03-04',
      desplazadaPor: 'RESTRICCION',
      noAntesDe: '2027-03-04',
    });
    // Jueves y viernes; el sábado es de otra modalidad: b, el sábado 06/03 (5 h).
    expect(tarea(g, ids.b).inicio).toBe('2027-03-06');
    g = await api.aplicar(obra.id, [
      { tipo: 'mover', tareaId: ids.a, noAntesDe: null },
    ]);
    expect(tarea(g, ids.a).inicio).toBe(LUNES);
  });

  it('modalidad por turno y tarea ruidosa sin franjas (CA-1.5, CA-1.7, CA-2.3)', async () => {
    const { ids, obra } = await api.obraConTres();
    const g = await api.aplicar(obra.id, [
      { tipo: 'modalidad', tareaId: ids.c, modalidad: 'TURNO_MANANA' },
    ]);
    expect(tarea(g, ids.c).turnos).toEqual([
      { fecha: LUNES, turno: 'M', horas: 4 },
      { fecha: '2027-03-02', turno: 'M', horas: 4 },
    ]);
    await ctx.prisma.fichaTecnica.update({
      where: { obraId: obra.id },
      data: { franjasRuido: [] },
    });
    const r = await api.lote(obra.id, [
      { tipo: 'ruidosa', tareaId: ids.c, ruidosa: true },
    ]);
    esProblema(r, 422, 'TAREA_SIN_TURNOS');
    expect(r.body.tareas).toEqual([ids.c]);
  });

  it('dependencias: ciclo y entre obras son 422 (CA-3.3)', async () => {
    const { ids, obra } = await api.obraConTres();
    const r = await api.lote(obra.id, [
      { tipo: 'dependencia', predecesoraId: ids.b, sucesoraId: ids.a },
    ]);
    esProblema(r, 422, 'DEPENDENCIA_CIRCULAR');
    expect(r.body.tareas).toEqual(expect.arrayContaining([ids.a, ids.b]));
    expect(r.body.tareas).toHaveLength(2);
    const otra = await api.obraConTres();
    esProblema(
      await api.lote(obra.id, [
        { tipo: 'dependencia', predecesoraId: otra.ids.a, sucesoraId: ids.c },
      ]),
      422,
      'DEPENDENCIA_ENTRE_OBRAS',
    );
    // Quitar la dependencia libera a b.
    const g = await api.aplicar(obra.id, [
      {
        tipo: 'dependencia',
        predecesoraId: ids.a,
        sucesoraId: ids.b,
        quitar: true,
      },
    ]);
    expect(tarea(g, ids.b).inicio).toBe(LUNES);
    expect(g.dependencias).toEqual([]);
  });

  it('crear, eliminar, renombrar y asignar ítems (RF-1)', async () => {
    const { ids, obra, etapaId, presupuesto } = await api.obraConTres();
    const nueva = randomUUID();
    let g = await api.aplicar(obra.id, [
      { tipo: 'crear', id: nueva, titulo: 'Limpieza final', etapaId },
      { tipo: 'eliminar', tareaId: ids.c },
      { tipo: 'renombrar', tareaId: ids.a, titulo: 'Demolición' },
    ]);
    expect(g.tareas.map((t) => t.titulo)).toEqual([
      'Demolición',
      'Tarea b',
      'Limpieza final',
    ]);
    expect(tarea(g, nueva)).toMatchObject({
      duracionHoras: null,
      inicio: null,
    });
    expect(g.armado).toBe(false);
    const items = await ctx.prisma.itemPresupuesto.findMany({
      where: { ambiente: { presupuestoId: presupuesto.id } },
    });
    g = await api.aplicar(obra.id, [
      { tipo: 'asignarItems', tareaId: nueva, itemIds: items.map((i) => i.id) },
    ]);
    expect(tarea(g, nueva).itemIds).toEqual(items.map((i) => i.id));
    // Un ítem de otro presupuesto no se asigna.
    const otra = await api.obraConCronograma();
    const ajeno = await ctx.prisma.itemPresupuesto.findFirstOrThrow({
      where: { ambiente: { presupuestoId: otra.presupuesto.id } },
    });
    esProblema(
      await api.lote(obra.id, [
        { tipo: 'asignarItems', tareaId: nueva, itemIds: [ajeno.id] },
      ]),
      400,
      'VALIDACION',
    );
  });

  it('etapas: crear, renombrar, reagrupar y fijar fechas (CA-8.2)', async () => {
    const { ids, obra, etapaId } = await api.obraConTres();
    const etapa = randomUUID();
    const g = await api.aplicar(obra.id, [
      { tipo: 'crearEtapa', id: etapa, nombre: 'Instalaciones' },
      { tipo: 'moverTarea', tareaId: ids.c, etapaId: etapa },
      { tipo: 'etapa', etapaId, nombre: 'Obra gruesa', fin: '2027-03-05' },
    ]);
    expect(g.etapas.map((e) => e.nombre)).toEqual([
      'Obra gruesa',
      'Instalaciones',
    ]);
    expect(g.etapas[0]).toMatchObject({
      inicio: LUNES,
      fin: '2027-03-05',
      manual: true,
    });
    expect(g.etapas[1]).toMatchObject({
      inicio: LUNES,
      fin: LUNES,
      manual: false,
    });
    expect(tarea(g, ids.c).etapaId).toBe(etapa);
  });

  it('solo la Arquitecta y con la obra abierta', async () => {
    const { ids, obra } = await api.obraConTres();
    const r = await api.cambiar(
      obra.id,
      {
        version: 0,
        cambios: [{ tipo: 'renombrar', tareaId: ids.a, titulo: 'x' }],
      },
      adm,
    );
    expect([403, 404]).toContain(r.status);
    // Suspendida, el plan queda congelado hasta reanudar (N-026).
    await ctx.prisma.obra.update({
      where: { id: obra.id },
      data: { estado: 'SUSPENDIDA' },
    });
    const suspendida = await api.lote(obra.id, [
      { tipo: 'renombrar', tareaId: ids.a, titulo: 'x' },
    ]);
    esProblema(suspendida, 409, 'TRANSICION_INVALIDA');
    expect(suspendida.body.detail).toContain('congelado');
    await ctx.prisma.obra.update({
      where: { id: obra.id },
      data: { estado: 'FINALIZADA' },
    });
    esProblema(
      await api.lote(obra.id, [
        { tipo: 'renombrar', tareaId: ids.a, titulo: 'x' },
      ]),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('el inicio previsto solo se edita antes de iniciar (plan S6)', async () => {
    const { obra } = await api.obraConTres();
    await ctx.prisma.obra.update({
      where: { id: obra.id },
      data: { estado: 'EN_CURSO' },
    });
    esProblema(
      await api.lote(obra.id, [
        { tipo: 'inicioPrevisto', fecha: '2027-03-08' },
      ]),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('una tarea de otra obra no se toca', async () => {
    const { obra } = await api.obraConTres();
    const otra = await api.obraConTres();
    esProblema(
      await api.lote(obra.id, [
        { tipo: 'renombrar', tareaId: otra.ids.a, titulo: 'x' },
      ]),
      404,
      'NO_ENCONTRADO',
    );
  });
});
