// T010 (spec 005, RF-7): la Arquitecta cancela con motivo; se cierran las
// tareas abiertas, se avisa a todos y se propone el saldo con el cliente por
// moneda, que Administración revisa y confirma.
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
} from './apoyo/app-de-prueba.js';
import { apiObras } from './apoyo/obras.js';
import { eventosOutbox } from './apoyo/presupuestos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import {
  COMPROMETIDO,
  type ComprometidoPort,
} from '../../src/modules/obras/puertos/puertos.js';

const API = '/api/v1';

describe('Cancelar la obra (RF-7)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiObras>;

  const cancelar = (s: Sesion, obraId: string, datos: object) =>
    ctx.http().post(`${API}/obras/${obraId}/cancelar`).set(s.auth).send(datos);
  const liquidacion = (s: Sesion, obraId: string) =>
    ctx
      .http()
      .get(`${API}/obras/${obraId}/liquidacion-cancelacion`)
      .set(s.auth);
  const confirmar = (s: Sesion, obraId: string, moneda: string) =>
    ctx
      .http()
      .post(`${API}/obras/${obraId}/liquidacion-cancelacion/confirmar`)
      .set(s.auth)
      .send({ moneda });
  const version = async (obraId: string) =>
    (await ctx.prisma.obra.findUniqueOrThrow({ where: { id: obraId } }))
      .version;
  const cobradoDe = async (presupuestoId: string) =>
    (
      await ctx.prisma.pago.findMany({ where: { cuota: { presupuestoId } } })
    ).reduce((a, p) => a + Number(p.monto), 0);

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiObras(ctx, arq, adm);
  });

  afterAll(async () => {
    await ctx?.cerrar();
    vi.restoreAllMocks();
  });

  it('al cancelar, las cuotas pendientes se anulan; la que está en validación espera a Administración (N-017, T035)', async () => {
    const { obra, presupuesto, cliente } = await api.obraCreada();
    const cuota = (
      numero: number,
      estado: 'PROGRAMADA' | 'HABILITADA' | 'VENCIDA',
    ) =>
      ctx.prisma.cuota.create({
        data: {
          presupuestoId: presupuesto.id,
          numero,
          concepto: `Cuota ${numero}`,
          monto: '100.00',
          moneda: 'ARS',
          disparadorTipo: 'AL_ACEPTAR',
          estado,
        },
      });
    const programada = await cuota(81, 'PROGRAMADA');
    const habilitada = await cuota(82, 'HABILITADA');
    const vencida = await cuota(83, 'VENCIDA');
    const enValidacion = await cuota(84, 'HABILITADA');
    const comp = await api.subirComprobante(cliente, enValidacion.id, '100.00');

    const r = await cancelar(arq, obra.id, {
      version: await version(obra.id),
      motivo: 'Se cae la obra',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const estado = async (id: string) =>
      (await ctx.prisma.cuota.findUniqueOrThrow({ where: { id } })).estado;
    expect(await estado(programada.id)).toBe('ANULADA');
    expect(await estado(habilitada.id)).toBe('ANULADA');
    expect(await estado(vencida.id)).toBe('ANULADA');
    expect(await estado(enValidacion.id)).toBe('EN_VALIDACION');
    const sena = await ctx.prisma.cuota.findFirstOrThrow({
      where: { presupuestoId: presupuesto.id, numero: 1 },
    });
    expect(sena.estado).toBe('PAGADA');
    const auditadas = await ctx.prisma.registroAuditoria.findMany({
      where: { accion: 'CUOTAS_ANULADAS', obraId: obra.id },
    });
    expect(auditadas).toHaveLength(1);

    // Rechazado su comprobante, la cuota de la obra cancelada se anula.
    const rech = await ctx
      .http()
      .post(`${API}/comprobantes/${comp.id}/rechazar`)
      .set(adm.auth)
      .send({ motivo: 'No llegó' });
    expect(rech.status, JSON.stringify(rech.body)).toBe(200);
    expect(await estado(enValidacion.id)).toBe('ANULADA');

    // Ni morosos ni pendiente en el estado de cuenta.
    const cuenta = await ctx
      .http()
      .get(`${API}/estado-de-cuenta`)
      .set(cliente.auth);
    const ars = cuenta.body.saldos.find(
      (x: { moneda: string }) => x.moneda === 'ARS',
    );
    expect(ars.pendiente).toBe('0.00');
  });

  it('cancela en curso: tareas cerradas, aviso, evento y saldo propuesto (CA-7.1, CA-7.2)', async () => {
    const { obra, usuario, presupuesto } = await api.obraCreada();
    await ctx.prisma.obra.update({
      where: { id: obra.id },
      data: { estado: 'EN_CURSO' },
    });
    // Una tarea abierta: la 007 la cierra consumiendo obra.cancelada.
    const abierta = await esperarA(() =>
      ctx.prisma.tarea.findFirst({ where: { obraId: obra.id } }),
    );
    const montos = vi
      .spyOn(ctx.app.get<ComprometidoPort>(COMPROMETIDO), 'montos')
      .mockResolvedValue({
        ejecutado: '1000.00',
        comprometido: '500.50',
        gastos: '0',
      });
    try {
      const r = await cancelar(arq, obra.id, {
        version: await version(obra.id),
        motivo: 'El cliente vendió la casa',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.estado).toBe('CANCELADA');
    } finally {
      montos.mockRestore();
    }
    expect(
      ctx.dobles.notificador.ultimo(usuario.email, 'OBRA_CANCELADA').datos
        .motivo,
    ).toBe('El cliente vendió la casa');
    expect(
      ctx.dobles.notificador
        .de(adm.email, 'LIQUIDACION_CANCELACION')
        .filter((m) => m.datos.obraId === obra.id),
    ).toHaveLength(1);
    expect(
      (await eventosOutbox(ctx, 'obra.cancelada')).filter(
        (e) => e.obraId === obra.id,
      ),
    ).toHaveLength(1);

    await esperarA(async () =>
      (await ctx.prisma.tarea.findUniqueOrThrow({ where: { id: abierta.id } }))
        .estado === 'CANCELADA'
        ? true
        : null,
    );

    const cobrado = await cobradoDe(presupuesto.id);
    const l = await liquidacion(adm, obra.id);
    expect(l.status, JSON.stringify(l.body)).toBe(200);
    expect(l.body).toEqual([
      expect.objectContaining({
        moneda: 'ARS',
        cobrado: cobrado.toFixed(2),
        ejecutado: '1000.00',
        comprometido: '500.50',
        gastos: '0.00',
        saldo: (cobrado - 1500.5).toFixed(2),
        sentido: cobrado > 1500.5 ? 'DEVOLVER' : 'COBRAR',
        estado: 'PROPUESTA',
        confirmadoEn: null,
      }),
    ]);
    // La Arquitecta también la ve; no la confirma.
    expect((await liquidacion(arq, obra.id)).status).toBe(200);
    expect((await confirmar(arq, obra.id, 'ARS')).status).toBe(403);

    const c = await confirmar(adm, obra.id, 'ARS');
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body).toMatchObject({ moneda: 'ARS', estado: 'CONFIRMADA' });
    expect(c.body.confirmadoEn).toBeTruthy();
    // Confirmar de nuevo no cambia nada.
    expect((await confirmar(adm, obra.id, 'ARS')).body.confirmadoEn).toBe(
      c.body.confirmadoEn,
    );
    expect((await confirmar(adm, obra.id, 'USD')).status).toBe(404);
  });

  it('con cobros en dólares, propone un saldo por moneda (CA-7.2, T034)', async () => {
    const { obra, presupuesto } = await api.obraCreada();
    const cuota = await ctx.prisma.cuota.create({
      data: {
        presupuestoId: presupuesto.id,
        numero: 90,
        concepto: 'Equipamiento importado',
        monto: '2500.00',
        moneda: 'USD',
        disparadorTipo: 'AL_ACEPTAR',
        estado: 'PAGADA',
        pagadaEn: new Date(),
      },
    });
    await ctx.prisma.pago.create({
      data: {
        cuotaId: cuota.id,
        monto: '2500.00',
        moneda: 'USD',
        medio: 'TRANSFERENCIA',
        fechaAcreditacion: new Date(),
        comprobanteIds: [],
        registradoPorId: adm.usuarioId,
      },
    });
    const montos = vi
      .spyOn(ctx.app.get<ComprometidoPort>(COMPROMETIDO), 'montos')
      .mockImplementation(async (_obraId, moneda) =>
        moneda === 'USD'
          ? { ejecutado: '3000.00', comprometido: '0', gastos: '0' }
          : { ejecutado: '0', comprometido: '0', gastos: '0' },
      );
    try {
      const r = await cancelar(arq, obra.id, {
        version: await version(obra.id),
        motivo: 'x',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    } finally {
      montos.mockRestore();
    }
    const l = await liquidacion(adm, obra.id);
    expect(l.body.map((x: { moneda: string }) => x.moneda)).toEqual([
      'ARS',
      'USD',
    ]);
    expect(l.body[1]).toMatchObject({
      cobrado: '2500.00',
      ejecutado: '3000.00',
      saldo: '-500.00',
      sentido: 'COBRAR',
    });
    expect(l.body[0].sentido).toBe('DEVOLVER');
    const c = await confirmar(adm, obra.id, 'USD');
    expect(c.body.estado).toBe('CONFIRMADA');
    expect((await liquidacion(adm, obra.id)).body[0].estado).toBe('PROPUESTA');
  });

  it('cancela pendiente de inicio y suspendida; no una finalizada (CA-7.1)', async () => {
    const a = await api.obraCreada();
    expect(
      (
        await cancelar(arq, a.obra.id, {
          version: await version(a.obra.id),
          motivo: 'x',
        })
      ).status,
    ).toBe(200);
    const b = await api.obraCreada();
    await ctx.prisma.obra.update({
      where: { id: b.obra.id },
      data: { estado: 'SUSPENDIDA' },
    });
    expect(
      (
        await cancelar(arq, b.obra.id, {
          version: await version(b.obra.id),
          motivo: 'x',
        })
      ).status,
    ).toBe(200);
    const c = await api.obraCreada();
    await ctx.prisma.obra.update({
      where: { id: c.obra.id },
      data: { estado: 'FINALIZADA' },
    });
    const r = await cancelar(arq, c.obra.id, {
      version: await version(c.obra.id),
      motivo: 'x',
    });
    expect(r.status).toBe(409);
    expect(r.body.codigo).toBe('TRANSICION_INVALIDA');
    expect((await liquidacion(adm, c.obra.id)).body).toEqual([]);
  });

  it('motivo obligatorio; solo la Arquitecta cancela; el cliente no ve la liquidación', async () => {
    const { obra, cliente } = await api.obraCreada();
    const v = await version(obra.id);
    expect(
      (await cancelar(arq, obra.id, { version: v, motivo: '  ' })).status,
    ).toBe(400);
    expect(
      (await cancelar(adm, obra.id, { version: v, motivo: 'x' })).status,
    ).toBe(403);
    expect((await liquidacion(cliente, obra.id)).status).toBe(403);
  });
});
