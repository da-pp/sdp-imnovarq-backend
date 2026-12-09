// Spec 006, T015: lo que ve cada perfil (RF-6 CA-6.5, RF-8 CA-8.3, RF-10).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { apiCronograma, LUNES } from './apoyo/cronograma.js';
import { crearUsuario } from './apoyo/datos.js';
import { clavesProhibidas } from './apoyo/presupuestos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import {
  EJECUCION_TAREAS,
  type EjecucionTareasPort,
} from '../../src/modules/cronograma/puertos/puertos.js';

const API = '/api/v1';

describe('Visibilidad del cronograma por perfil', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiCronograma>;

  const linea = (obraId: string, s: Sesion) =>
    ctx
      .http()
      .get(`${API}/obras/${obraId}/cronograma/linea-de-tiempo`)
      .set(s.auth);

  /** Obra de tres tareas con un hito en a, una línea base por adicional y un diseñador. */
  async function preparada() {
    const o = await api.obraConTres();
    const dis = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: { disenadorId: dis.id, tieneDiseno: true },
    });
    await api.aplicar(o.obra.id, [
      {
        tipo: 'marcarHito',
        id: randomUUID(),
        tareaId: o.ids.a,
        nombre: 'Fin de demolición',
      },
    ]);
    await ctx.prisma.lineaBase.create({
      data: {
        obraId: o.obra.id,
        numero: 2,
        tipo: 'ADICIONAL',
        motivo: 'Motivo interno que el cliente no ve',
        origen: `MANUAL:${randomUUID()}`,
        finEstimado: new Date('2027-03-02T00:00:00Z'),
        snapshot: {},
      },
    });
    return { ...o, dis: await iniciarSesion(ctx, dis.email) };
  }

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCronograma(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  it('el cliente ve etapas, hitos y fin, sin tareas ni costos, y el texto del cambio (CA-8.3, CA-7.3)', async () => {
    const { obra, cliente } = await preparada();
    const r = await linea(obra.id, cliente);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ fin: '2027-03-02' });
    expect(r.body.etapas).toEqual([
      expect.objectContaining({
        inicio: LUNES,
        fin: '2027-03-02',
        avance: null,
        hitos: [
          expect.objectContaining({
            nombre: 'Fin de demolición',
            fecha: LUNES,
            aprobado: false,
          }),
        ],
      }),
    ]);
    expect(r.body.cambios).toEqual([
      expect.objectContaining({
        motivo: 'Adicional aprobado.',
        finEstimado: '2027-03-02',
      }),
    ]);
    const texto = JSON.stringify(r.body);
    expect(texto).not.toContain('Tarea a');
    expect(texto).not.toContain('Motivo interno');
    expect(
      clavesProhibidas(r.body, /^(tareas|monto|costo|precio|cuotaId)$/),
    ).toEqual([]);
    // El Gantt completo no es para el cliente.
    expect((await api.ver(obra.id, cliente)).status).toBe(403);
  });

  it('el avance de cada etapa sale de la ejecución (007)', async () => {
    const { obra, cliente } = await preparada();
    const espia = vi
      .spyOn(ctx.app.get<EjecucionTareasPort>(EJECUCION_TAREAS), 'avance')
      .mockResolvedValue('37.50');
    try {
      expect((await linea(obra.id, cliente)).body.etapas[0].avance).toBe(
        '37.50',
      );
    } finally {
      espia.mockRestore();
    }
  });

  it('el diseñador ve etapas y fin, sin hitos; tiene la pestaña Cronograma (N-023)', async () => {
    const { obra, dis } = await preparada();
    const r = await linea(obra.id, dis);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.etapas[0]).not.toHaveProperty('hitos');
    expect(r.body.etapas[0].fin).toBe('2027-03-02');
    const o = await ctx.http().get(`${API}/obras/${obra.id}`).set(dis.auth);
    expect(o.body.pestanas).toContain('CRONOGRAMA');
    const a = await ctx.http().get(`${API}/obras/${obra.id}`).set(adm.auth);
    expect(a.body.pestanas).toContain('CRONOGRAMA');
  });

  it('la semana de la Arquitecta junta los turnos de todas sus obras (CA-6.5)', async () => {
    const uno = await api.obraConTres();
    const dos = await api.obraConTres();
    const r = await ctx
      .http()
      .get(`${API}/cronograma/semana?desde=${LUNES}`)
      .set(arq.auth);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const obras = new Set(
      r.body.turnos.map((t: { obraId: string }) => t.obraId),
    );
    expect(obras.has(uno.obra.id) && obras.has(dos.obra.id)).toBe(true);
    expect(
      r.body.turnos.find((t: { tareaId: string }) => t.tareaId === uno.ids.a),
    ).toMatchObject({
      fecha: LUNES,
      tarea: 'Tarea a',
    });
    expect(
      (
        await ctx
          .http()
          .get(`${API}/cronograma/semana?desde=${LUNES}`)
          .set(adm.auth)
      ).status,
    ).toBe(403);
  });

  it('el contratista previsto ve solo la fecha y el nombre de la obra; aceptada, el detalle (CA-10.1, S3)', async () => {
    const { obra, ids } = await api.obraConTres();
    const contratista = await sesionComo(ctx, 'CONTRATISTA');
    await api.aplicar(obra.id, [
      {
        tipo: 'contratista',
        tareaId: ids.a,
        contratistaId: contratista.usuarioId,
      },
      {
        tipo: 'contratista',
        tareaId: ids.b,
        contratistaId: contratista.usuarioId,
      },
    ]);
    const agenda = () =>
      ctx
        .http()
        .get(`${API}/mi-agenda?desde=${LUNES}&hasta=2027-03-07`)
        .set(contratista.auth);
    let r = await agenda();
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.dias).toEqual([
      { fecha: LUNES, items: [{ confirmada: false, obra: obra.nombre }] },
      {
        fecha: '2027-03-02',
        items: [{ confirmada: false, obra: obra.nombre }],
      },
    ]);
    const espia = vi
      .spyOn(ctx.app.get<EjecucionTareasPort>(EJECUCION_TAREAS), 'aceptadas')
      .mockResolvedValue(new Set([ids.a]));
    try {
      r = await agenda();
      expect(r.body.dias[0].items).toEqual([
        expect.objectContaining({
          confirmada: true,
          tareaId: ids.a,
          turno: 'M',
          direccion: expect.any(String),
        }),
        expect.objectContaining({
          confirmada: true,
          tareaId: ids.a,
          turno: 'T',
        }),
      ]);
    } finally {
      espia.mockRestore();
    }
    // No le abre la obra ni la línea de tiempo.
    expect([403, 404]).toContain((await linea(obra.id, contratista)).status);
    expect(
      (
        await ctx
          .http()
          .get(`${API}/mi-agenda?desde=${LUNES}&hasta=2027-03-07`)
          .set(arq.auth)
      ).status,
    ).toBe(403);
  });
});
