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
  COMPROMETIDO,
  type ComprometidoPort,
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

  /** num/den de un monto "1234.56", al centavo y mitad hacia arriba (como decimal.ts). */
  const parte = (monto: string, num: bigint, den: bigint) => {
    const c = BigInt(monto.replace('.', ''));
    const r = (c * num * 2n + den) / (den * 2n);
    return `${r / 100n}.${String(r % 100n).padStart(2, '0')}`;
  };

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

    // Una sola tarea con el único ítem: aprobada, la obra está al 100 % (CA-11.1).
    expect(await avances(o.obra.id, o.presupuesto.id)).toEqual({
      lista: '100.00',
      carpeta: '100.00',
      ejecutado: '100.00',
    });
    // La línea de tiempo de la 006 usa el mismo valor, sin dobles.
    const linea = await api.get(
      `/obras/${o.obra.id}/cronograma/linea-de-tiempo`,
    );
    expect(linea.status, JSON.stringify(linea.body)).toBe(200);
    expect(
      linea.body.etapas.map((e: { avance: string | null }) => e.avance),
    ).toContain('100.00');

    // CA-11.4, real (sin dobles): el ejecutado es la parte del total aceptado
    // con imprevistos e IVA; acá, todo. Las cuotas suman ese mismo total.
    const p = await api.get(`/presupuestos/${o.presupuesto.id}`);
    expect(p.status).toBe(200);
    const montos = await ctx.app
      .get<ComprometidoPort>(COMPROMETIDO)
      .montos(o.obra.id, p.body.moneda);
    expect(montos.ejecutado).toBe(p.body.totales.total);
    const cuotas = await ctx.prisma.cuota.findMany({
      where: { presupuestoId: o.presupuesto.id, moneda: p.body.moneda },
    });
    expect(
      cuotas.reduce((t, c) => t + Math.round(Number(c.monto) * 100), 0) / 100,
    ).toBe(Number(p.body.totales.total));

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

  it('encargo: cada tarea pesa por el precio de su partida; el ejecutado es esa parte del total (CA-11.3, CA-11.4)', async () => {
    const o = await api.obraConTres();
    const p1 = await ctx.prisma.partida.create({
      data: {
        presupuestoId: o.presupuesto.id,
        numero: 91,
        titulo: 'Cocina',
        vinietas: [],
        incluye: [],
        noIncluye: [],
        costo: '200',
        precio: '300',
        estado: 'ACEPTADA',
      },
    });
    const p2 = await ctx.prisma.partida.create({
      data: {
        presupuestoId: o.presupuesto.id,
        numero: 92,
        titulo: 'Baño',
        vinietas: [],
        incluye: [],
        noIncluye: [],
        costo: '50',
        precio: '100',
        estado: 'ACEPTADA',
      },
    });
    const ids = [o.ids.a, o.ids.b, o.ids.c];
    await ctx.prisma.tareaItem.deleteMany({ where: { tareaId: { in: ids } } });
    await ctx.prisma.tarea.update({
      where: { id: o.ids.a },
      data: { partidaId: p1.id, estado: 'APROBADA' },
    });
    await ctx.prisma.tarea.update({
      where: { id: o.ids.b },
      data: { partidaId: p2.id },
    });
    // c, sin ítems ni partida, no pesa.
    const r = await avances(o.obra.id, o.presupuesto.id);
    expect(r.carpeta).toBe('75.00');
    expect(r.lista).toBe('75.00');
    // CA-11.4, real y con una fracción parcial: el 75 % del total aceptado,
    // al centavo (el redondeo no se aleja más de medio centavo).
    const p = await api.get(`/presupuestos/${o.presupuesto.id}`);
    const { ejecutado } = await ctx.app
      .get<ComprometidoPort>(COMPROMETIDO)
      .montos(o.obra.id, p.body.moneda);
    expect(ejecutado).toBe(parte(p.body.totales.total, 3n, 4n));
  });

  it('obra cancelada: el avance y el ejecutado no cambian al cancelar ni al confirmar la liquidación (CA-11.1, CA-11.4)', async () => {
    const o = await api.obraConTres();
    const partida = (numero: number, titulo: string, precio: string) =>
      ctx.prisma.partida.create({
        data: {
          presupuestoId: o.presupuesto.id,
          numero,
          titulo,
          vinietas: [],
          incluye: [],
          noIncluye: [],
          costo: '1',
          precio,
          estado: 'ACEPTADA',
        },
      });
    const p1 = await partida(93, 'Estructura', '900');
    const p2 = await partida(94, 'Pintura', '100');
    const ids = [o.ids.a, o.ids.b, o.ids.c];
    await ctx.prisma.tareaItem.deleteMany({ where: { tareaId: { in: ids } } });
    await ctx.prisma.tarea.update({
      where: { id: o.ids.a },
      data: { partidaId: p1.id, estado: 'APROBADA' },
    });
    await ctx.prisma.tarea.update({
      where: { id: o.ids.b },
      data: { partidaId: p2.id },
    });
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: { estado: 'EN_CURSO' },
    });
    // El cliente pagó solo 100 de la seña: al cancelar, debe el saldo.
    await ctx.prisma.pago.updateMany({
      where: { cuota: { presupuestoId: o.presupuesto.id } },
      data: { monto: '100' },
    });
    const moneda = (await api.get(`/presupuestos/${o.presupuesto.id}`)).body
      .moneda as 'ARS' | 'USD';
    const comprometido = ctx.app.get<ComprometidoPort>(COMPROMETIDO);
    const antes = await avances(o.obra.id, o.presupuesto.id);
    expect(antes.carpeta).toBe('90.00');
    const ejecutadoAntes = (await comprometido.montos(o.obra.id, moneda))
      .ejecutado;
    // 90 % del total aceptado, al centavo.
    const p = await api.get(`/presupuestos/${o.presupuesto.id}`);
    expect(ejecutadoAntes).toBe(parte(p.body.totales.total, 9n, 10n));

    const obra = await ctx.prisma.obra.findUniqueOrThrow({
      where: { id: o.obra.id },
    });
    const r = await api.post(`/obras/${o.obra.id}/cancelar`, {
      version: obra.version,
      motivo: 'Se cae la obra',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await esperarA(async () =>
      (await ctx.prisma.tarea.findUniqueOrThrow({ where: { id: o.ids.b } }))
        .estado === 'CANCELADA'
        ? true
        : null,
    );
    // Las canceladas siguen en el denominador: no pasa a 100 %.
    expect(await avances(o.obra.id, o.presupuesto.id)).toEqual(antes);

    // La liquidación usa el mismo ejecutado; el cliente debe el saldo.
    const l = await api.get(`/obras/${o.obra.id}/liquidacion-cancelacion`, adm);
    expect(l.status, JSON.stringify(l.body)).toBe(200);
    expect(l.body[0]).toMatchObject({
      ejecutado: ejecutadoAntes,
      sentido: 'COBRAR',
    });
    const c = await api.post(
      `/obras/${o.obra.id}/liquidacion-cancelacion/confirmar`,
      { moneda },
      adm,
    );
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    // Con la cuota «Saldo por cancelación» creada, la base no crece.
    expect(
      await ctx.prisma.liquidacionCancelacion.findFirst({
        where: { obraId: o.obra.id, cuotaId: { not: null } },
      }),
    ).not.toBeNull();
    expect((await comprometido.montos(o.obra.id, moneda)).ejecutado).toBe(
      ejecutadoAntes,
    );
    expect(await avances(o.obra.id, o.presupuesto.id)).toEqual(antes);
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
