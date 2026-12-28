// Spec 012, T007: liquidación de la cuenta (RF-7, regla 4). `liquidada` (H9)
// es falsa con deuda, con un comprobante por validar o con un gasto pendiente
// de aceptación, y verdadera en cero; el saldo a favor de un fondo se liquida
// con una devolución (H8); al cancelar la obra, el saldo de cada moneda va al
// campo `gastos` de la liquidación de la 005, también en una moneda que solo
// tiene cuenta (CA-7.2, N-053).
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import type { Response } from 'supertest';
import { apiGastosCliente } from './apoyo/gastos-cliente.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import {
  COMPROMETIDO,
  type ComprometidoPort,
} from '../../src/modules/obras/puertos/puertos.js';

describe('Gastos del cliente: liquidación (RF-7)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiGastosCliente>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiGastosCliente(ctx, arq, adm);
  });
  afterAll(async () => {
    await ctx?.cerrar();
    vi.restoreAllMocks();
  });

  const liquidada = async (obraId: string) => {
    const r = await api.vista(obraId);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body.liquidada as boolean;
  };

  /** Cobrado de la 004 (la seña) en ARS. */
  const cobradoDe = async (presupuestoId: string) =>
    (
      await ctx.prisma.pago.findMany({
        where: { moneda: 'ARS', cuota: { presupuestoId } },
      })
    ).reduce((a, p) => a + Number(p.monto), 0);

  /** Cancela con ejecutado, comprometido y gastos de la 005 en cero; devuelve la liquidación. */
  async function cancelar(obraId: string) {
    const montos = vi
      .spyOn(ctx.app.get<ComprometidoPort>(COMPROMETIDO), 'montos')
      .mockResolvedValue({ ejecutado: '0', comprometido: '0', gastos: '0' });
    try {
      const { version } = await ctx.prisma.obra.findUniqueOrThrow({
        where: { id: obraId },
      });
      const r = await api.post(
        `/obras/${obraId}/cancelar`,
        { version, motivo: 'El cliente vendió la casa' },
        arq,
      );
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    } finally {
      montos.mockRestore();
    }
    const l = await api.get(`/obras/${obraId}/liquidacion-cancelacion`, adm);
    expect(l.status, JSON.stringify(l.body)).toBe(200);
    return l.body as {
      moneda: string;
      cobrado: string;
      gastos: string;
      saldo: string;
      sentido: string;
    }[];
  }

  it('liquidada: falsa con deuda, con un comprobante por validar o con un gasto pendiente; verdadera en cero (CA-7.1, H9)', async () => {
    const o = await api.obraConCuenta();
    expect(await liquidada(o.obra.id)).toBe(true);
    await api.gasto(o.cuentaId, o.obra.id, { monto: '1500.00' });
    expect(await liquidada(o.obra.id)).toBe(false);

    const m = await api.pago(o.cuentaId, o.obra.id, o.cliente, '1500.00');
    expect(await liquidada(o.obra.id)).toBe(false);
    expect((await api.validar(m.id)).status).toBe(200);
    expect(await liquidada(o.obra.id)).toBe(true);

    // Un comprobante por validar, aunque sea de más, impide liquidar.
    const extra = await api.pago(o.cuentaId, o.obra.id, o.cliente, '10.00');
    expect(await liquidada(o.obra.id)).toBe(false);
    expect((await api.rechazarMovimiento(extra.id, 'Duplicado')).status).toBe(
      200,
    );
    expect(await liquidada(o.obra.id)).toBe(true);

    // Un gasto pendiente de aceptación también; rechazado, ya no.
    const p = await api.gasto(o.cuentaId, o.obra.id, { sinTicket: true });
    expect(await liquidada(o.obra.id)).toBe(false);
    expect((await api.rechazarGasto(p.id, 'No', o.cliente)).status).toBe(200);
    expect(await liquidada(o.obra.id)).toBe(true);

    // Las solicitudes sin comprar no cuentan.
    await api.solicitud(o.cuentaId);
    expect(await liquidada(o.obra.id)).toBe(true);

    // Cada moneda cuenta: una deuda en USD la vuelve falsa.
    const usd = await api.cuenta(o.obra.id, 'USD');
    await api.gasto(usd.id, o.obra.id, { monto: '10.00' });
    expect(await liquidada(o.obra.id)).toBe(false);
  });

  it('un fondo con saldo a favor se liquida con la devolución; de más 422; en Finalizada se puede, en Cancelada no (CA-7.1, H8, H11)', async () => {
    const o = await api.obraConCuenta({ modalidad: 'FONDO_ANTICIPADO' });
    await api.acreditar(o.cuentaId, o.obra.id, o.cliente, '5000.00');
    await api.gasto(o.cuentaId, o.obra.id, { monto: '2000.00' });
    expect(await liquidada(o.obra.id)).toBe(false);

    await api.forzarEstado(o.obra.id, 'FINALIZADA');
    esProblema(
      await api.devolver(o.cuentaId, o.obra.id, { monto: '3000.01' }),
      422,
      'DEVOLUCION_SUPERA_SALDO',
    );
    const r = await api.devolver(o.cuentaId, o.obra.id, { monto: '3000.00' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.resumen).toMatchObject({ saldo: '0.00', sentido: 'CERO' });
    expect(await liquidada(o.obra.id)).toBe(true);
    // Sin saldo a favor no hay nada que devolver.
    esProblema(
      await api.devolver(o.cuentaId, o.obra.id, { monto: '0.01' }),
      422,
      'DEVOLUCION_SUPERA_SALDO',
    );

    const c = await api.obraConCuenta({ modalidad: 'FONDO_ANTICIPADO' });
    await api.acreditar(c.cuentaId, c.obra.id, c.cliente, '100.00');
    await api.forzarEstado(c.obra.id, 'CANCELADA');
    esProblema(
      await api.devolver(c.cuentaId, c.obra.id, { monto: '100.00' }),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('al cancelar, la deuda de la cuenta corriente suma a gastos y a lo que paga el cliente; pendientes y solicitudes no cuentan (CA-7.2)', async () => {
    const o = await api.obraConCuenta();
    await api.gasto(o.cuentaId, o.obra.id, { monto: '1500.00' });
    await api.gasto(o.cuentaId, o.obra.id, {
      monto: '700.00',
      sinTicket: true,
    });
    await api.solicitud(o.cuentaId, { montoEstimado: '99999.00' });
    await api.solicitudAprobada(o.cuentaId, o.cliente, {
      montoEstimado: '50000.00',
    });
    const cobrado = await cobradoDe(o.presupuesto.id);
    const l = await cancelar(o.obra.id);
    expect(l).toEqual([
      expect.objectContaining({
        moneda: 'ARS',
        cobrado: cobrado.toFixed(2),
        gastos: '1500.00',
        saldo: (cobrado - 1500).toFixed(2),
      }),
    ]);
  });

  it('al cancelar, el saldo a favor de un fondo resta en gastos y suma a lo que devuelve el estudio (CA-7.2)', async () => {
    const o = await api.obraConCuenta({ modalidad: 'FONDO_ANTICIPADO' });
    await api.acreditar(o.cuentaId, o.obra.id, o.cliente, '10000.00');
    await api.gasto(o.cuentaId, o.obra.id, { monto: '4000.00' });
    const cobrado = await cobradoDe(o.presupuesto.id);
    const [ars] = await cancelar(o.obra.id);
    expect(ars).toMatchObject({
      moneda: 'ARS',
      gastos: '-6000.00',
      saldo: (cobrado + 6000).toFixed(2),
      sentido: 'DEVOLVER',
    });
  });

  it('un gasto en paralelo a la cancelación: o entra en la liquidación o es 409 por la obra cancelada (CA-7.2, plan §10)', async () => {
    const o = await api.obraConCuenta();
    await api.gasto(o.cuentaId, o.obra.id, { monto: '1000.00' });
    const ticketId = await api.subirTicket(o.obra.id);
    const cobrado = await cobradoDe(o.presupuesto.id);
    const { version } = await ctx.prisma.obra.findUniqueOrThrow({
      where: { id: o.obra.id },
    });

    // La cancelación se demora entre el saldo de la cuenta y los montos de la
    // 005, y en ese hueco llega el gasto. Si la liquidación se calculara fuera
    // de la transacción o sin bloquear la obra, el gasto entraría en la
    // cuenta y no en la liquidación.
    let gasto: Promise<Response> | undefined;
    let termino = false;
    const montos = vi
      .spyOn(ctx.app.get<ComprometidoPort>(COMPROMETIDO), 'montos')
      .mockImplementation(async () => {
        if (!gasto) {
          gasto = api
            .cargarGasto(o.cuentaId, o.obra.id, { monto: '500.00', ticketId })
            .then((r) => {
              termino = true;
              return r;
            });
          const limite = Date.now() + 1500;
          while (!termino && Date.now() < limite)
            await new Promise((r) => setTimeout(r, 50));
        }
        return { ejecutado: '0', comprometido: '0', gastos: '0' };
      });
    let cancelada: Response;
    try {
      cancelada = await api.post(
        `/obras/${o.obra.id}/cancelar`,
        { version, motivo: 'El cliente vendió la casa' },
        arq,
      );
    } finally {
      montos.mockRestore();
    }
    expect(cancelada.status, JSON.stringify(cancelada.body)).toBe(200);
    expect(gasto).toBeDefined();
    const g = await gasto!;

    const l = await api.get(`/obras/${o.obra.id}/liquidacion-cancelacion`, adm);
    expect(l.status, JSON.stringify(l.body)).toBe(200);
    const [ars] = l.body as { gastos: string; saldo: string }[];
    if (g.status === 201) {
      expect(ars).toMatchObject({
        gastos: '1500.00',
        saldo: (cobrado - 1500).toFixed(2),
      });
    } else {
      esProblema(g, 409, 'TRANSICION_INVALIDA');
      expect(ars).toMatchObject({
        gastos: '1000.00',
        saldo: (cobrado - 1000).toFixed(2),
      });
    }
    // La cuenta y la liquidación coinciden siempre.
    const { saldo } = await api.resumen(o.obra.id);
    expect(ars.gastos).toBe((-Number(saldo)).toFixed(2));
  });

  it('una cuenta USD en una obra en pesos crea la liquidación en USD; sin cuentas, la liquidación queda como hoy (CA-7.2, plan §10)', async () => {
    const o = await api.obraConCliente();
    const usd = await api.cuenta(o.obra.id, 'USD');
    await api.gasto(usd.id, o.obra.id, { monto: '50.00' });
    const l = await cancelar(o.obra.id);
    expect(l.map((x) => x.moneda)).toEqual(['ARS', 'USD']);
    expect(l[1]).toMatchObject({
      cobrado: '0.00',
      gastos: '50.00',
      saldo: '-50.00',
      sentido: 'COBRAR',
    });
    expect(l[0]).toMatchObject({ gastos: '0.00' });

    const sin = await api.obraConCliente();
    const cobrado = await cobradoDe(sin.presupuesto.id);
    expect(await cancelar(sin.obra.id)).toEqual([
      expect.objectContaining({
        moneda: 'ARS',
        cobrado: cobrado.toFixed(2),
        gastos: '0.00',
        saldo: cobrado.toFixed(2),
      }),
    ]);
  });
});
