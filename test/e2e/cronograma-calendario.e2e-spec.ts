// Spec 006, T012: feriados, horarios de la ficha y entregas (RF-2, RF-4).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
  esperarA,
} from './apoyo/app-de-prueba.js';
import { apiCronograma, type Gantt, LUNES, tarea } from './apoyo/cronograma.js';
import { crearClienteConCuenta } from './apoyo/datos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import {
  ENTREGAS_TAREA,
  type EntregasTareaPort,
} from '../../src/modules/cronograma/puertos/puertos.js';

const API = '/api/v1';

describe('Calendario del cronograma (RF-2, RF-4)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let sis: Sesion;
  let api: ReturnType<typeof apiCronograma>;

  const feriados = (s: Sesion) =>
    ctx.http().get(`${API}/feriados?anio=2027`).set(s.auth);
  const inicioDe = async (obraId: string, tareaId: string) =>
    tarea((await api.ver(obraId)).body as Gantt, tareaId).inicio;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    sis = await sesionComo(ctx, 'SISTEMA');
    api = apiCronograma(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  it('lee los feriados precargados el personal, no el cliente', async () => {
    const r = await feriados(adm);
    expect(r.status).toBe(200);
    expect(r.body).toEqual(
      expect.arrayContaining([
        {
          fecha: '2027-03-24',
          descripcion: expect.stringContaining('Memoria'),
        },
      ]),
    );
    const { usuario } = await crearClienteConCuenta(ctx);
    const cliente = await iniciarSesion(ctx, usuario.email);
    expect((await feriados(cliente)).status).toBe(403);
  });

  it('Sistema da de alta, edita y quita feriados, auditado; el cronograma se recalcula (CA-2.1)', async () => {
    const { obra, ids } = await api.obraConTres();
    const alta = (s: Sesion) =>
      ctx
        .http()
        .post(`${API}/feriados`)
        .set(s.auth)
        .send({ fecha: LUNES, descripcion: 'Feriado puente' });
    expect((await alta(arq)).status).toBe(403);
    const r = await alta(sis);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    esProblema(await alta(sis), 409, 'FERIADO_DUPLICADO');
    // a pasa del lunes al martes y b la sigue.
    await esperarA(
      async () => (await inicioDe(obra.id, ids.a)) === '2027-03-02',
    );
    expect(await inicioDe(obra.id, ids.b)).toBe('2027-03-03');

    const e = await ctx
      .http()
      .patch(`${API}/feriados/${LUNES}`)
      .set(sis.auth)
      .send({ fecha: '2027-03-02' });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    await esperarA(async () => (await inicioDe(obra.id, ids.a)) === LUNES);
    expect(await inicioDe(obra.id, ids.b)).toBe('2027-03-03');

    expect(
      (await ctx.http().delete(`${API}/feriados/2027-03-02`).set(sis.auth))
        .status,
    ).toBe(204);
    await esperarA(
      async () => (await inicioDe(obra.id, ids.b)) === '2027-03-02',
    );
    expect(
      (
        await ctx.prisma.registroAuditoria.findMany({
          where: {
            entidad: 'feriado',
            accion: {
              in: ['FERIADO_CREADO', 'FERIADO_EDITADO', 'FERIADO_ELIMINADO'],
            },
          },
        })
      ).map((a) => a.accion),
    ).toEqual(
      expect.arrayContaining([
        'FERIADO_CREADO',
        'FERIADO_EDITADO',
        'FERIADO_ELIMINADO',
      ]),
    );
    esProblema(
      await ctx.http().delete(`${API}/feriados/2027-03-02`).set(sis.auth),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('cambiar los horarios permitidos o las franjas de ruido de la ficha recalcula (CA-1.7, CA-2.3)', async () => {
    const { obra, ids } = await api.obraConTres();
    const ficha = (datos: object) =>
      ctx
        .http()
        .patch(`${API}/obras/${obra.id}/ficha-tecnica`)
        .set(arq.auth)
        .send(datos);
    // Solo por la tarde: 8 h de a son dos tardes.
    let r = await ficha({
      horariosPermitidos: [
        {
          dias: ['LUN', 'MAR', 'MIE', 'JUE', 'VIE'],
          desde: '14:00',
          hasta: '18:00',
        },
      ],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await esperarA(
      async () =>
        tarea((await api.ver(obra.id)).body as Gantt, ids.a).fin ===
        '2027-03-02',
    );
    // c, ruidosa, solo puede los miércoles a la tarde.
    await api.aplicar(obra.id, [
      { tipo: 'ruidosa', tareaId: ids.c, ruidosa: true },
    ]);
    r = await ficha({
      franjasRuido: [{ dias: ['MIE'], desde: '14:00', hasta: '18:00' }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.franjasRuido).toEqual([
      { dias: ['MIE'], desde: '14:00', hasta: '18:00' },
    ]);
    await esperarA(
      async () => (await inicioDe(obra.id, ids.c)) === '2027-03-03',
    );
    const h = await ctx
      .http()
      .get(`${API}/obras/${obra.id}/ficha-tecnica/historial`)
      .set(arq.auth);
    expect(h.body.map((x: { campo: string }) => x.campo)).toEqual(
      expect.arrayContaining(['horariosPermitidos', 'franjasRuido']),
    );
  });

  it('una entrega de materiales posterior mueve la tarea y arrastra a las sucesoras (CA-4.1)', async () => {
    const { obra, ids } = await api.obraConTres();
    const espia = vi
      .spyOn(ctx.app.get<EntregasTareaPort>(ENTREGAS_TAREA), 'fechaEntrega')
      .mockImplementation(
        async (tareas) =>
          new Map(tareas.includes(ids.a) ? [[ids.a, '2027-03-03']] : []),
      );
    try {
      const g = await api.aplicar(obra.id, [
        { tipo: 'renombrar', tareaId: ids.c, titulo: 'Otra' },
      ]);
      expect(tarea(g, ids.a)).toMatchObject({
        inicio: '2027-03-03',
        desplazadaPor: 'MATERIALES',
      });
      expect(tarea(g, ids.b).inicio).toBe('2027-03-04');
    } finally {
      espia.mockRestore();
    }
  });
});
