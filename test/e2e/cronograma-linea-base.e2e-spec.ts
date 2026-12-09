// Spec 006, T013: línea base (RF-7) y su efecto en el fin estimado (CA-6.4).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
  esperarA,
} from './apoyo/app-de-prueba.js';
import { apiCronograma, type Gantt, LUNES, tarea } from './apoyo/cronograma.js';
import { eventosOutbox } from './apoyo/presupuestos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { hoyEnArgentina } from '../../src/modules/cobros/disparadores/fechas.js';
import { LineaBaseService } from '../../src/modules/cronograma/linea-base/linea-base.service.js';
import {
  DISENO_CERRADO,
  type DisenoCerradoPort,
  TAREAS_ASIGNADAS,
  type TareasAsignadasPort,
} from '../../src/modules/obras/puertos/puertos.js';

const API = '/api/v1';

describe('Línea base (RF-7)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiCronograma>;
  let lineas: LineaBaseService;

  const historial = (obraId: string) =>
    ctx
      .http()
      .get(`${API}/obras/${obraId}/cronograma/lineas-base`)
      .set(arq.auth);

  /**
   * Obra de tres tareas (a → b, c) en curso desde el lunes 01/03/2027, con la
   * línea base 1 congelada por el consumidor de obra.iniciada.
   */
  async function iniciada() {
    const o = await api.obraConTres();
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: { estado: 'EN_CURSO', fechaInicio: new Date(`${LUNES}T12:00:00Z`) },
    });
    await lineas.alIniciar({
      obraId: o.obra.id,
      presupuestoId: o.presupuesto.id,
      clienteId: o.ficha.id,
    });
    return o;
  }

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCronograma(ctx, arq, adm);
    lineas = ctx.app.get(LineaBaseService);
  });
  afterAll(() => ctx?.cerrar());

  it('iniciar la obra congela la línea base 1, una sola vez (CA-7.1)', async () => {
    const { obra, gantt } = await api.obraConCronograma();
    await api.aplicar(obra.id, [
      { tipo: 'duracion', tareaId: gantt.tareas[0].id, horas: '8' },
    ]);
    const espias = [
      vi
        .spyOn(ctx.app.get<DisenoCerradoPort>(DISENO_CERRADO), 'aprobado')
        .mockResolvedValue(true),
      vi
        .spyOn(
          ctx.app.get<TareasAsignadasPort>(TAREAS_ASIGNADAS),
          'todasAsignadasYAceptadas',
        )
        .mockResolvedValue(true),
    ];
    try {
      const v = (
        await ctx.prisma.obra.findUniqueOrThrow({ where: { id: obra.id } })
      ).version;
      const r = await ctx
        .http()
        .post(`${API}/obras/${obra.id}/iniciar`)
        .set(arq.auth)
        .send({ version: v });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    } finally {
      espias.forEach((e) => e.mockRestore());
    }
    await esperarA(() =>
      ctx.prisma.lineaBase.findFirst({ where: { obraId: obra.id } }),
    );
    // Ancla en el día de inicio.
    const c = await ctx.prisma.cronograma.findUniqueOrThrow({
      where: { obraId: obra.id },
    });
    expect(c.inicioPrevisto).toEqual(hoyEnArgentina(new Date()));
    // Un reintento del evento no crea otra.
    await lineas.alIniciar({
      obraId: obra.id,
      presupuestoId: '',
      clienteId: '',
    });
    const h = await historial(obra.id);
    expect(h.status).toBe(200);
    expect(h.body).toEqual([
      expect.objectContaining({
        numero: 1,
        tipo: 'INICIO',
        motivoCliente: expect.any(String),
      }),
    ]);
    const g = (await api.ver(obra.id)).body as Gantt & {
      lineaBase: { numero: number; desvioDias: number };
    };
    expect(g.lineaBase).toMatchObject({ numero: 1, desvioDias: 0 });
    // obra.creada y obra.iniciada comparten clave y ninguna se descarta (N-023).
    const descartadas = await ctx.prisma.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM nest_outbox.dead_letters WHERE payload->>'obraId' = $1`,
      obra.id,
    );
    expect(Number(descartadas[0].n)).toBe(0);
    // Cada línea base queda auditada (plan §3-IV).
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: { accion: 'LINEA_BASE_CREADA', obraId: obra.id },
      }),
    ).toBe(1);
  });

  it('reanudar corre las pendientes lo que duró la suspensión y congela otra con el motivo (CA-7.2, CA-7.3)', async () => {
    const { obra, ids } = await iniciada();
    // Suspendida el martes 02/03 y reanudada el jueves 04/03: 2 días de obra.
    await ctx.prisma.cambioEstadoObra.create({
      data: {
        obraId: obra.id,
        de: 'EN_CURSO',
        a: 'SUSPENDIDA',
        motivo: 'Lluvia',
        fecha: new Date('2027-03-02T11:00:00Z'),
      },
    });
    await ctx.prisma.cambioEstadoObra.create({
      data: {
        obraId: obra.id,
        de: 'SUSPENDIDA',
        a: 'EN_CURSO',
        motivo: 'Paró la lluvia',
        fecha: new Date('2027-03-04T11:00:00Z'),
      },
    });
    const evento = {
      obraId: obra.id,
      presupuestoId: '',
      clienteId: '',
      motivo: 'Paró la lluvia',
    };
    await lineas.alReanudar(evento);
    await lineas.alReanudar(evento);
    const g = (await api.ver(obra.id)).body as Gantt;
    // a y c, hechas el lunes, no se mueven; b (del martes) pasa al jueves.
    expect(tarea(g, ids.a).inicio).toBe(LUNES);
    expect(tarea(g, ids.c).inicio).toBe(LUNES);
    expect(tarea(g, ids.b).inicio).toBe('2027-03-04');
    expect(g.fin).toBe('2027-03-04');
    const h = (await historial(obra.id)).body;
    expect(
      h.map((l: { numero: number; tipo: string }) => [l.numero, l.tipo]),
    ).toEqual([
      [2, 'SUSPENSION'],
      [1, 'INICIO'],
    ]);
    expect(h[0]).toMatchObject({
      motivo: 'Paró la lluvia',
      finEstimado: '2027-03-04',
    });
    // El cliente recibe la fecha nueva con el texto por tipo (CA-7.3, plan S4).
    expect(
      (await eventosOutbox(ctx, 'cronograma.fin-cambiado')).filter(
        (e) => e.obraId === obra.id,
      ),
    ).toEqual([
      expect.objectContaining({
        finAnterior: '2027-03-02',
        finNuevo: '2027-03-04',
        motivo: 'Reprogramación por suspensión de la obra.',
      }),
    ]);
  });

  it('alta manual por un adicional, con motivo, solo con la obra en curso (CA-7.2)', async () => {
    const { obra } = await iniciada();
    const r = await ctx
      .http()
      .post(`${API}/obras/${obra.id}/cronograma/lineas-base`)
      .set(arq.auth)
      .send({ motivo: 'Adicional: cambio de revestimiento' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body[0]).toMatchObject({
      numero: 2,
      tipo: 'ADICIONAL',
      motivoCliente: 'Adicional aprobado.',
    });
    const pendiente = await api.obraConTres();
    esProblema(
      await ctx
        .http()
        .post(`${API}/obras/${pendiente.obra.id}/cronograma/lineas-base`)
        .set(arq.auth)
        .send({ motivo: 'Adicional' }),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('cancelar la obra libera los turnos futuros', async () => {
    const { obra, presupuesto, ficha } = await iniciada();
    expect(
      await ctx.prisma.ocupacionTarea.count({ where: { obraId: obra.id } }),
    ).toBeGreaterThan(0);
    await lineas.alCancelar({
      obraId: obra.id,
      presupuestoId: presupuesto.id,
      clienteId: ficha.id,
    });
    expect(
      await ctx.prisma.ocupacionTarea.count({ where: { obraId: obra.id } }),
    ).toBe(0);
  });
});
