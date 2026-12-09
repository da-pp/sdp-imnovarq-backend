// Spec 006, T011: un contratista en varias obras (RF-5).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
  esperarA,
} from './apoyo/app-de-prueba.js';
import { apiCronograma, LUNES } from './apoyo/cronograma.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

const API = '/api/v1';

describe('Contratistas en varias obras (RF-5)', () => {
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

  it('rechaza un turno que el contratista ya tiene en otra obra, con el detalle (CA-5.1, CA-5.3)', async () => {
    const uno = await api.obraConTres();
    const dos = await api.obraConTres();
    const c = await sesionComo(ctx, 'CONTRATISTA');
    await api.aplicar(uno.obra.id, [
      { tipo: 'contratista', tareaId: uno.ids.a, contratistaId: c.usuarioId },
    ]);
    const r = await api.lote(dos.obra.id, [
      { tipo: 'contratista', tareaId: dos.ids.a, contratistaId: c.usuarioId },
    ]);
    esProblema(r, 409, 'CONFLICTO_CONTRATISTA');
    expect(r.body.conflictos).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          tareaId: dos.ids.a,
          tarea: 'Tarea a',
          fecha: LUNES,
          turno: 'M',
          obraId: uno.obra.id,
          obra: uno.obra.nombre,
          tareaAjenaId: uno.ids.a,
        }),
      ]),
    );
    // Nada se guardó.
    const t = await ctx.prisma.tarea.findUniqueOrThrow({
      where: { id: dos.ids.a },
    });
    expect(t.contratistaPrevistoId).toBeNull();
  });

  it('dos obras por día, una por turno: mañana en una y tarde en otra es válido (CA-5.2)', async () => {
    const uno = await api.obraConTres();
    const dos = await api.obraConTres();
    const c = await sesionComo(ctx, 'CONTRATISTA');
    await api.aplicar(uno.obra.id, [
      { tipo: 'modalidad', tareaId: uno.ids.c, modalidad: 'TURNO_MANANA' },
      { tipo: 'duracion', tareaId: uno.ids.c, horas: '4' },
      { tipo: 'contratista', tareaId: uno.ids.c, contratistaId: c.usuarioId },
    ]);
    const g = await api.aplicar(dos.obra.id, [
      { tipo: 'modalidad', tareaId: dos.ids.c, modalidad: 'TURNO_TARDE' },
      { tipo: 'duracion', tareaId: dos.ids.c, horas: '4' },
      { tipo: 'contratista', tareaId: dos.ids.c, contratistaId: c.usuarioId },
    ]);
    expect(g.tareas.find((t) => t.id === dos.ids.c)?.turnos).toEqual([
      { fecha: LUNES, turno: 'T', horas: 4 },
    ]);
    // Un día completo en la segunda sí choca.
    esProblema(
      await api.lote(dos.obra.id, [
        { tipo: 'modalidad', tareaId: dos.ids.c, modalidad: 'DIA_COMPLETO' },
      ]),
      409,
      'CONFLICTO_CONTRATISTA',
    );
  });

  it('dos lotes a la vez sobre el mismo contratista: uno gana y el otro choca', async () => {
    const uno = await api.obraConTres();
    const dos = await api.obraConTres();
    const c = await sesionComo(ctx, 'CONTRATISTA');
    const [r1, r2] = await Promise.all([
      api.lote(uno.obra.id, [
        { tipo: 'contratista', tareaId: uno.ids.a, contratistaId: c.usuarioId },
      ]),
      api.lote(dos.obra.id, [
        { tipo: 'contratista', tareaId: dos.ids.a, contratistaId: c.usuarioId },
      ]),
    ]);
    expect([r1.status, r2.status].sort((x, y) => x - y)).toEqual([200, 409]);
    expect(
      await ctx.prisma.ocupacionTarea.count({
        where: {
          contratistaId: c.usuarioId,
          fecha: new Date(`${LUNES}T00:00:00Z`),
        },
      }),
    ).toBe(2);
  });

  it('un recálculo externo guarda igual, marca el conflicto y avisa a la Arquitecta', async () => {
    const uno = await api.obraConTres();
    const dos = await api.obraConTres();
    const c = await sesionComo(ctx, 'CONTRATISTA');
    await api.aplicar(uno.obra.id, [
      { tipo: 'contratista', tareaId: uno.ids.a, contratistaId: c.usuarioId },
    ]);
    // En la segunda, a está el martes (no choca).
    await api.aplicar(dos.obra.id, [
      { tipo: 'mover', tareaId: dos.ids.a, noAntesDe: '2027-03-02' },
      { tipo: 'contratista', tareaId: dos.ids.a, contratistaId: c.usuarioId },
    ]);
    // Quitar la restricción por fuera del lote (como haría otro proceso) y recalcular por la ficha.
    await ctx.prisma.tarea.update({
      where: { id: dos.ids.a },
      data: { noAntesDe: null },
    });
    const ficha = await ctx
      .http()
      .patch(`${API}/obras/${dos.obra.id}/ficha-tecnica`)
      .set(arq.auth)
      .send({
        horariosPermitidos: [
          {
            dias: ['LUN', 'MAR', 'MIE', 'JUE', 'VIE', 'SAB'],
            desde: '08:00',
            hasta: '18:00',
          },
        ],
      });
    expect(ficha.status, JSON.stringify(ficha.body)).toBe(200);
    await esperarA(async () =>
      ctx.dobles.notificador
        .de(arq.email, 'CONFLICTO_CRONOGRAMA')
        .some((m) => m.datos.obraId === dos.obra.id),
    );
    const g = (await api.ver(dos.obra.id)).body;
    expect(
      g.tareas.find((t: { id: string }) => t.id === dos.ids.a).inicio,
    ).toBe(LUNES);
    expect(g.conflictos).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tareaId: dos.ids.a, obraId: uno.obra.id }),
      ]),
    );
  });
});
