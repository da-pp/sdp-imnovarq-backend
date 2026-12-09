// T036 (spec 005, CA-7.2; N-017): la liquidación confirmada se salda.
// Si el cliente debe, una cuota «Saldo por cancelación» que paga como
// cualquier otra; si el estudio devuelve, la devolución con su constancia.
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { PNG } from './apoyo/cobros.js';
import { apiObras } from './apoyo/obras.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import {
  COMPROMETIDO,
  type ComprometidoPort,
} from '../../src/modules/obras/puertos/puertos.js';

const API = '/api/v1';

describe('Saldar la liquidación de cancelación (T036)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiObras>;

  const liquidacion = async (s: Sesion, obraId: string) =>
    (
      await ctx
        .http()
        .get(`${API}/obras/${obraId}/liquidacion-cancelacion`)
        .set(s.auth)
    ).body[0];
  const confirmar = (obraId: string) =>
    ctx
      .http()
      .post(`${API}/obras/${obraId}/liquidacion-cancelacion/confirmar`)
      .set(adm.auth)
      .send({ moneda: 'ARS' });
  const devolver = (
    s: Sesion,
    obraId: string,
    campos: Record<string, string> = {},
  ) =>
    ctx
      .http()
      .post(`${API}/obras/${obraId}/liquidacion-cancelacion/devolucion`)
      .set(s.auth)
      .field('moneda', 'ARS')
      .field('medio', 'TRANSFERENCIA')
      .field('fecha', '2026-12-09')
      .field(campos)
      .attach('adjunto', PNG, {
        filename: 'transferencia.png',
        contentType: 'image/png',
      });

  /** Obra cancelada con lo ejecutado dado: el saldo es cobrado − ejecutado. */
  async function cancelada(ejecutado: (cobrado: number) => string) {
    const o = await api.obraCreada();
    const pagos = await ctx.prisma.pago.findMany({
      where: { cuota: { presupuestoId: o.presupuesto.id } },
    });
    const cobrado = pagos.reduce((a, p) => a + Number(p.monto), 0);
    const montos = vi
      .spyOn(ctx.app.get<ComprometidoPort>(COMPROMETIDO), 'montos')
      .mockResolvedValue({
        ejecutado: ejecutado(cobrado),
        comprometido: '0',
        gastos: '0',
      });
    try {
      const { version } = await ctx.prisma.obra.findUniqueOrThrow({
        where: { id: o.obra.id },
      });
      const r = await ctx
        .http()
        .post(`${API}/obras/${o.obra.id}/cancelar`)
        .set(arq.auth)
        .send({ version, motivo: 'Se cae la obra' });
      if (r.status !== 200) throw new Error(JSON.stringify(r.body));
    } finally {
      montos.mockRestore();
    }
    return { ...o, cobrado };
  }

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiObras(ctx, arq, adm);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it(
    'si el cliente debe, confirmar crea la cuota de saldo; pagarla salda la liquidación',
    { timeout: 30_000 },
    async () => {
      const { obra, cliente, cobrado } = await cancelada((c) =>
        (c + 250).toFixed(2),
      );
      const c = await confirmar(obra.id);
      expect(c.status, JSON.stringify(c.body)).toBe(200);
      expect(c.body).toMatchObject({ estado: 'CONFIRMADA', sentido: 'COBRAR' });
      expect(c.body.cuotaId).toEqual(expect.any(String));
      const cuota = await ctx.prisma.cuota.findUniqueOrThrow({
        where: { id: c.body.cuotaId },
      });
      expect(cuota).toMatchObject({
        obraId: obra.id,
        estado: 'HABILITADA',
        concepto: 'Saldo por cancelación',
        moneda: 'ARS',
      });
      expect(cuota.monto.toFixed(2)).toBe('250.00');
      expect(cobrado).toBeGreaterThan(0);
      // Confirmar otra vez no crea otra cuota.
      expect((await confirmar(obra.id)).body.cuotaId).toBe(c.body.cuotaId);

      // Un rechazo no la anula aunque la obra esté cancelada.
      const comp = await api.subirComprobante(cliente, cuota.id, '250.00');
      await ctx
        .http()
        .post(`${API}/comprobantes/${comp.id}/rechazar`)
        .set(adm.auth)
        .send({ motivo: 'Ilegible' });
      expect(
        (await ctx.prisma.cuota.findUniqueOrThrow({ where: { id: cuota.id } }))
          .estado,
      ).toBe('HABILITADA');

      await api.pagar(adm, cliente, cuota);
      const l = await esperarA(async () => {
        const x = await liquidacion(adm, obra.id);
        return x.estado === 'SALDADA' ? x : null;
      });
      expect(l.saldadaEn).toEqual(expect.any(String));
    },
  );

  it(
    'si el estudio devuelve, Administración registra la devolución y se emite la constancia',
    { timeout: 30_000 },
    async () => {
      const { obra, usuario, cliente } = await cancelada(() => '0');
      // Sin confirmar, no se devuelve.
      esProblema(await devolver(adm, obra.id), 409, 'TRANSICION_INVALIDA');
      const c = await confirmar(obra.id);
      expect(c.body).toMatchObject({
        estado: 'CONFIRMADA',
        sentido: 'DEVOLVER',
        cuotaId: null,
      });
      esProblema(await devolver(arq, obra.id), 403, 'SIN_PERMISO');

      const d = await devolver(adm, obra.id);
      expect(d.status, JSON.stringify(d.body)).toBe(201);
      expect(d.body).toMatchObject({
        estado: 'SALDADA',
        devolucion: {
          numero: expect.stringMatching(/^DEV-\d{4}-\d{4}$/),
          monto: c.body.saldo,
          medio: 'TRANSFERENCIA',
          fecha: '2026-12-09',
        },
      });
      const registro = await ctx.prisma.registroAuditoria.findFirst({
        where: { accion: 'DEVOLUCION_REGISTRADA', obraId: obra.id },
      });
      expect(registro?.usuarioId).toBe(adm.usuarioId);
      // Una sola por liquidación.
      esProblema(await devolver(adm, obra.id), 409, 'TRANSICION_INVALIDA');

      const aviso = await esperarA(async () =>
        ctx.dobles.notificador
          .de(usuario.email, 'DEVOLUCION_REGISTRADA')
          .find((m) => m.datos.devolucionId === d.body.devolucion.id),
      );
      expect(aviso.datos.numero).toBe(d.body.devolucion.numero);

      // El cliente la ve en su estado de cuenta y descarga la constancia.
      const cuenta = await ctx
        .http()
        .get(`${API}/estado-de-cuenta`)
        .set(cliente.auth);
      expect(cuenta.body.devoluciones).toEqual([
        expect.objectContaining({
          id: d.body.devolucion.id,
          numero: d.body.devolucion.numero,
          monto: c.body.saldo,
          moneda: 'ARS',
        }),
      ]);
      const pdf = await ctx
        .http()
        .get(`${API}/devoluciones/${d.body.devolucion.id}/pdf`)
        .set(cliente.auth)
        .buffer(true);
      expect(pdf.status).toBe(200);
      expect(pdf.headers['content-type']).toContain('application/pdf');

      // Otro cliente no la ve.
      const otro = await api.obraCreada();
      esProblema(
        await ctx
          .http()
          .get(`${API}/devoluciones/${d.body.devolucion.id}/pdf`)
          .set(otro.cliente.auth),
        404,
        'NO_ENCONTRADO',
      );
    },
  );

  it(
    'con saldo cero, queda saldada al confirmarla',
    { timeout: 30_000 },
    async () => {
      const { obra } = await cancelada((c) => c.toFixed(2));
      const c = await confirmar(obra.id);
      expect(c.body).toMatchObject({
        estado: 'SALDADA',
        sentido: 'SALDADO',
        cuotaId: null,
      });
    },
  );
});
