// Spec 014, T019: correcciones de la verificación.
// - R1: un fallo transitorio al activar no pierde el encargo; la
//   reconciliación periódica lo crea una sola vez.
// - R2: las carreras sobre índices únicos responden 409/422, no 500, y no se
//   vincula a mano una tarea de partida de otro encargo.
// - R3: la instalación con un feriado y con la activación antes de generar el
//   cronograma.
// - R6: con la obra cancelada no se activa; un plazo fijo ya pasado queda "a
//   confirmar".
// - R7: la reconciliación va de a lotes y no toma señas recién pagadas; una
//   activación sin fecha de entrega no recalcula el cronograma.
import { randomUUID } from 'node:crypto';
import type { Prisma } from '../../src/generated/prisma/client.js';
import {
  CUOTAS_PRESUPUESTO,
  type CuotasPresupuestoPort,
} from '../../src/modules/cobros/puertos/cuotas-presupuesto.js';
import { CambiosCronograma } from '../../src/modules/cronograma/cambios/cambios.service.js';
import { GeneracionCronograma } from '../../src/modules/cronograma/generacion/generacion.service.js';
import { ReconciliacionEncargos } from '../../src/modules/encargos/activacion/reconciliacion.service.js';
import {
  claveObraEncargos,
  EVENTOS_ENCARGOS,
} from '../../src/modules/encargos/eventos.js';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiEncargos, PARTIDAS } from './apoyo/encargos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

/** Semana del 01/03/2027 (sin feriados, salvo el que inserta el test de R3). */
const VIERNES = '2027-03-05';
const LUNES_SIGUIENTE = '2027-03-08';
const MARTES_SIGUIENTE = '2027-03-09';
const COCINA = PARTIDAS[0].titulo;

const ordenados = (xs: number[]) => [...xs].sort((a, b) => a - b);

describe('Encargos: correcciones de la verificación (T019)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiEncargos>;
  let reconciliacion: ReconciliacionEncargos;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiEncargos(ctx, arq, adm);
    reconciliacion = ctx.app.get(ReconciliacionEncargos);
  });
  afterAll(() => ctx?.cerrar());

  const objetoDe = async (presupuestoId: string) =>
    (
      await ctx.prisma.presupuesto.findUnique({
        where: { id: presupuestoId },
        select: { objeto: true },
      })
    )?.objeto;

  /**
   * CUOTAS_PRESUPUESTO.anticipo falla una vez para el presupuesto con ese
   * objeto (un error transitorio de la activación); los demás siguen igual.
   */
  function anticipoFallaUnaVez(objeto: string) {
    const cuotas = ctx.app.get<CuotasPresupuestoPort>(CUOTAS_PRESUPUESTO, {
      strict: false,
    });
    const original = cuotas.anticipo.bind(cuotas);
    const estado = { fallas: 0 };
    const espia = vi
      .spyOn(cuotas, 'anticipo')
      .mockImplementation(
        async (presupuestoId: string, tx?: Prisma.TransactionClient) => {
          if (
            estado.fallas === 0 &&
            (await objetoDe(presupuestoId)) === objeto
          ) {
            estado.fallas++;
            throw new Error('Caída transitoria de la base');
          }
          return original(presupuestoId, tx);
        },
      );
    return { estado, restaurar: () => espia.mockRestore() };
  }

  /**
   * La reconciliación solo toma señas pagadas hace más de 10 minutos: corre
   * con el RELOJ de prueba 11 minutos adelante y lo devuelve a su lugar.
   */
  async function reconciliarMasTarde(): Promise<number> {
    const corrido = 11 * 60_000;
    ctx.dobles.reloj.avanzar(corrido);
    try {
      return await reconciliacion.reconciliar();
    } finally {
      ctx.dobles.reloj.avanzar(-corrido);
    }
  }

  const encargos = (presupuestoId: string) =>
    ctx.prisma.encargo.count({ where: { presupuestoId } });

  // ---------------------------------------------------------------- R1

  it('R1: el principal cuya activación falló lo crea la reconciliación, una sola vez', async () => {
    const objeto = `Cocina reconciliada ${randomUUID().slice(0, 8)}`;
    const falla = anticipoFallaUnaVez(objeto);
    try {
      const a = await api.armarPrincipal({ objeto, plazo: { dias: 10 } });
      await esperarA(
        async () =>
          falla.estado.fallas === 1 &&
          (await api.retenidos(`obra-${a.obra.id}`)) === 0,
        { timeoutMs: 10_000 },
      );
      expect(await encargos(a.presupuesto.id)).toBe(0);
      // El consumidor no dejó el mensaje en dead letters (N-031).
      expect(await api.muertos('obra.creada', a.presupuesto.id)).toEqual([]);

      // Recién pagada: la reconciliación no compite con el consumidor.
      await reconciliacion.reconciliar();
      expect(await encargos(a.presupuesto.id)).toBe(0);
      expect(await reconciliarMasTarde()).toBeGreaterThanOrEqual(1);
      expect(await encargos(a.presupuesto.id)).toBe(1);
      const e = await ctx.prisma.encargo.findUniqueOrThrow({
        where: { presupuestoId: a.presupuesto.id },
      });
      expect(e).toMatchObject({
        obraId: a.obra.id,
        esAdicional: false,
        estado: 'EN_FABRICACION',
      });
      expect(api.dia(e.fechaEstimada)).toBe('2026-12-18');
      // Idempotente: otra pasada no crea otro.
      await reconciliarMasTarde();
      expect(await encargos(a.presupuesto.id)).toBe(1);
      await esperarA(async () =>
        (await api.eventos('encargos.activado')).some(
          (x) => x.encargoId === e.id,
        ),
      );
    } finally {
      falla.restaurar();
    }
  });

  it('R1: el adicional cuya activación falló lo crea la reconciliación con su obra (presupuestos.obra_id)', async () => {
    const objeto = `Placard reconciliado ${randomUUID().slice(0, 8)}`;
    const base = await api.obraConCliente();
    const falla = anticipoFallaUnaVez(objeto);
    try {
      const a = await api.armarAdicional(base.obra.id, base, { objeto });
      await esperarA(
        async () =>
          falla.estado.fallas === 1 &&
          (await api.retenidos(`adicional-${a.presupuesto.id}`)) === 0,
        { timeoutMs: 10_000 },
      );
      expect(await encargos(a.presupuesto.id)).toBe(0);
      await reconciliarMasTarde();
      const e = await ctx.prisma.encargo.findUniqueOrThrow({
        where: { presupuestoId: a.presupuesto.id },
      });
      expect(e).toMatchObject({ obraId: base.obra.id, esAdicional: true });
      await reconciliarMasTarde();
      expect(await encargos(a.presupuesto.id)).toBe(1);
    } finally {
      falla.restaurar();
    }
  });

  // ---------------------------------------------------------------- R2

  it('R2: dos PUT de instalaciones en paralelo con la misma tarea: un 200 y un 409, nunca 500', async () => {
    const e = await api.encargoAdicional({ plazo: null });
    const otro = await api.armarAdicional(e.obra.id, e);
    const otroEncargo = await api.encargoDe(otro.presupuesto.id);
    const { gantt } = await api.conCronograma(e.obra.id);
    const tareaId = gantt.tareas[0].id;
    const rs = await Promise.all([
      api.vincular(e.encargo.id, [tareaId]),
      api.vincular(otroEncargo.id, [tareaId]),
    ]);
    expect(
      ordenados(rs.map((r) => r.status)),
      JSON.stringify(rs.map((r) => r.body)),
    ).toEqual([200, 409]);
    esProblema(
      rs.find((r) => r.status === 409)!,
      409,
      'INSTALACION_EN_OTRO_ENCARGO',
    );
    expect(
      await ctx.prisma.encargoInstalacion.count({ where: { tareaId } }),
    ).toBe(1);
  });

  it('R2: no se vincula a mano una tarea que es de partida de otro encargo (409)', async () => {
    const e = await api.encargoPrincipal({ plazo: null });
    const { tarea } = await api.conCronograma(e.obra.id);
    const adicional = await api.armarAdicional(e.obra.id, e);
    const encargo = await api.encargoDe(adicional.presupuesto.id);
    esProblema(
      await api.vincular(encargo.id, [tarea(COCINA).id]),
      409,
      'INSTALACION_EN_OTRO_ENCARGO',
    );
    expect(
      await ctx.prisma.encargoInstalacion.count({
        where: { tareaId: tarea(COCINA).id },
      }),
    ).toBe(0);
  });

  it('R2: dos reemplazos en paralelo del mismo documento: un 201 y un 409 TRANSICION_INVALIDA', async () => {
    const e = await api.encargoPrincipal({ plazo: null });
    const d = await api.documento(e.encargo.id);
    const [a1, a2] = [
      await api.archivoDocumento(e.encargo.id),
      await api.archivoDocumento(e.encargo.id),
    ];
    const rs = await Promise.all([
      api.crearDocumento(e.encargo.id, { archivoId: a1, reemplazaId: d.id }),
      api.crearDocumento(e.encargo.id, { archivoId: a2, reemplazaId: d.id }),
    ]);
    expect(
      ordenados(rs.map((r) => r.status)),
      JSON.stringify(rs.map((r) => r.body)),
    ).toEqual([201, 409]);
    esProblema(
      rs.find((r) => r.status === 409)!,
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('R2: el mismo comprobante en dos pagos en paralelo: un 201 y un 422 ARCHIVO_INVALIDO', async () => {
    const e = await api.encargoPrincipal({ plazo: null });
    const comprobanteId = await api.comprobantePagoId(e.encargo.id);
    const rs = await Promise.all([
      api.registrarPago(e.encargo.id, { comprobanteId }),
      api.registrarPago(e.encargo.id, { comprobanteId }),
    ]);
    expect(
      ordenados(rs.map((r) => r.status)),
      JSON.stringify(rs.map((r) => r.body)),
    ).toEqual([201, 422]);
    esProblema(
      rs.find((r) => r.status === 422)!,
      422,
      'ARCHIVO_INVALIDO',
    );
  });

  // ---------------------------------------------------------------- R3

  it('R3: entrega el viernes con el lunes siguiente feriado: la instalación va el martes', async () => {
    const fecha = new Date(`${LUNES_SIGUIENTE}T00:00:00Z`);
    const previo = await ctx.prisma.feriado.findUnique({ where: { fecha } });
    if (!previo)
      await ctx.prisma.feriado.create({
        data: { fecha, descripcion: 'Feriado de prueba (014 T019)' },
      });
    try {
      const e = await api.encargoPrincipal({ plazo: null });
      const { tarea } = await api.conCronograma(e.obra.id);
      const cocina = tarea(COCINA).id;
      const r = await api.reprogramar(e.encargo.id, {
        fecha: VIERNES,
        motivo: 'Fecha confirmada por el taller',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      await esperarA(
        async () => (await api.inicio(e.obra.id, cocina)) === MARTES_SIGUIENTE,
        { timeoutMs: 10_000 },
      );
    } finally {
      if (!previo) await ctx.prisma.feriado.delete({ where: { fecha } });
    }
  });

  it('R3: el encargo activado antes de generar el cronograma ya restringe la instalación', async () => {
    const objeto = `Cocina antes del cronograma ${randomUUID().slice(0, 8)}`;
    const gen = ctx.app.get(GeneracionCronograma);
    const original = gen.generar.bind(gen);
    // La generación automática de esa obra espera a que el encargo exista.
    const espia = vi
      .spyOn(gen, 'generar')
      .mockImplementation(async (obraId: string, usuarioId?: string) => {
        const o = await ctx.prisma.obra.findUnique({
          where: { id: obraId },
          select: { presupuesto: { select: { objeto: true } } },
        });
        if (!usuarioId && o?.presupuesto.objeto === objeto) return false;
        return original(obraId, usuarioId);
      });
    try {
      const e = await api.encargoPrincipal({
        objeto,
        plazo: { fecha: VIERNES },
      });
      await esperarA(
        async () => (await api.retenidos(`obra-${e.obra.id}`)) === 0,
        { timeoutMs: 10_000 },
      );
      expect(
        await ctx.prisma.cronograma.findUnique({
          where: { obraId: e.obra.id },
        }),
      ).toBeNull();
      espia.mockRestore();
      const g = await api.post(
        `/obras/${e.obra.id}/cronograma/generar`,
        {},
        arq,
      );
      expect(g.status, JSON.stringify(g.body)).toBe(200);
      const { tarea } = await api.conCronograma(e.obra.id);
      expect(await api.inicio(e.obra.id, tarea(COCINA).id)).toBe(
        LUNES_SIGUIENTE,
      );
    } finally {
      espia.mockRestore();
    }
  });

  // ---------------------------------------------------------------- R6

  it('R6: con la obra cancelada el adicional no se activa (ni al reintentar ni al reconciliar), sin dead letters', async () => {
    const objeto = `Mesada de obra cancelada ${randomUUID().slice(0, 8)}`;
    const base = await api.obraConCliente();
    const falla = anticipoFallaUnaVez(objeto);
    try {
      const a = await api.armarAdicional(base.obra.id, base, { objeto });
      await esperarA(
        async () =>
          falla.estado.fallas === 1 &&
          (await api.retenidos(`adicional-${a.presupuesto.id}`)) === 0,
        { timeoutMs: 10_000 },
      );
      await api.forzarEstado(base.obra.id, 'CANCELADA');
      await reconciliarMasTarde();
      await api.republicar(
        'cobros.adicional-validado',
        `adicional-${a.presupuesto.id}`,
        {
          presupuestoId: a.presupuesto.id,
          obraId: base.obra.id,
          cuotaId: a.cuotas[0].id,
        },
      );
      await esperarA(
        async () =>
          (await api.retenidos(`adicional-${a.presupuesto.id}`)) === 0,
        { timeoutMs: 10_000 },
      );
      expect(await encargos(a.presupuesto.id)).toBe(0);
      expect(
        await api.muertos('cobros.adicional-validado', a.presupuesto.id),
      ).toEqual([]);
    } finally {
      falla.restaurar();
    }
  });

  it('R6: un plazo fijo que ya pasó al activarse deja la fecha a confirmar (conserva el plazo pactado)', async () => {
    const pasada = api.hoy(-3);
    const e = await api.encargoPrincipal({ plazo: { fecha: pasada } });
    expect(api.dia(e.encargo.plazoFecha)).toBe(pasada);
    expect(e.encargo).toMatchObject({
      fechaEstimada: null,
      fechaEntrega: null,
    });
    const v = await api.vista(e.encargo.id, e.cliente);
    expect(v).toMatchObject({ fechaEstimada: null, entrega: { fecha: null } });
  });

  // ---------------------------------------------------------------- R7

  it('R7: activar un encargo sin fecha (a confirmar) no recalcula el cronograma; cambiar la instalación sí', async () => {
    const e = await api.encargoPrincipal({ plazo: null });
    expect(e.encargo.fechaEntrega).toBeNull();
    const { tarea } = await api.conCronograma(e.obra.id);
    expect(tarea(COCINA).id).toBeTruthy();
    const clave = claveObraEncargos(e.obra.id);
    await esperarA(async () => (await api.retenidos(clave)) === 0, {
      timeoutMs: 10_000,
    });
    const version = async () =>
      (
        await ctx.prisma.cronograma.findUniqueOrThrow({
          where: { obraId: e.obra.id },
        })
      ).version;
    const antes = await version();
    const cambios = ctx.app.get(CambiosCronograma);
    const recalcular = vi.spyOn(cambios, 'recalcular');
    const deLaObra = () =>
      recalcular.mock.calls.filter(([obraId]) => obraId === e.obra.id).length;
    const evento = {
      obraId: e.obra.id,
      encargoId: e.encargo.id,
      usuarioId: null,
    };
    try {
      await api.republicar(EVENTOS_ENCARGOS.activado, clave, evento);
      await esperarA(async () => (await api.retenidos(clave)) === 0, {
        timeoutMs: 10_000,
      });
      expect(deLaObra()).toBe(0);
      expect(await version()).toBe(antes);

      await api.republicar(EVENTOS_ENCARGOS.instalacionesCambiadas, clave, {
        ...evento,
        usuarioId: arq.usuarioId,
      });
      await esperarA(async () => (await api.retenidos(clave)) === 0, {
        timeoutMs: 10_000,
      });
      expect(deLaObra()).toBe(1);
    } finally {
      recalcular.mockRestore();
    }
  });
});
