// T016 (spec 004, RF-1, RF-3): al aceptarse el presupuesto (o confirmarse el
// plan tras una aceptación parcial) se materializan sus cuotas a cobrar; la
// seña queda habilitada y se avisa al cliente (CA-6.3).
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
} from './apoyo/app-de-prueba.js';
import { apiCobros, PLAN_COMPLETO } from './apoyo/cobros.js';
import { crearClienteConCuenta } from './apoyo/datos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import { CuotasService } from '../../src/modules/cobros/cuotas/cuotas.service.js';

describe('Cuotas a cobrar (RF-1, RF-3)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiCobros>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba({ reales: ['presupuestos', 'clientes'] });
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiCobros(ctx, arq);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it('al aceptar, crea una cuota por cada una del plan: la seña habilitada, el resto programadas', async () => {
    const { p, cuotas } = await api.aceptada(PLAN_COMPLETO);
    expect(
      cuotas.map((c) => ({
        numero: c.numero,
        monto: c.monto.toFixed(2),
        moneda: c.moneda,
        estado: c.estado,
        esSena: c.esSena,
        disparadorTipo: c.disparadorTipo,
        concepto: c.concepto,
        presupuestoId: c.presupuestoId,
      })),
    ).toEqual([
      {
        numero: 1,
        monto: '400.00',
        moneda: 'ARS',
        estado: 'HABILITADA',
        esSena: true,
        disparadorTipo: 'AL_ACEPTAR',
        concepto: 'Al aceptar (seña)',
        presupuestoId: p.id,
      },
      {
        numero: 2,
        monto: '200.00',
        moneda: 'ARS',
        estado: 'PROGRAMADA',
        esSena: false,
        disparadorTipo: 'FECHA',
        concepto: 'El 01/03/2031',
        presupuestoId: p.id,
      },
      {
        numero: 3,
        monto: '100.00',
        moneda: 'ARS',
        estado: 'PROGRAMADA',
        esSena: false,
        disparadorTipo: 'HITO_CRONOGRAMA',
        concepto: 'Fin de instalaciones',
        presupuestoId: p.id,
      },
      {
        numero: 4,
        monto: '100.00',
        moneda: 'ARS',
        estado: 'PROGRAMADA',
        esSena: false,
        disparadorTipo: 'HITO_EVENTO',
        concepto: 'Fin de fabricación',
        presupuestoId: p.id,
      },
      {
        numero: 5,
        monto: '200.00',
        moneda: 'ARS',
        estado: 'PROGRAMADA',
        esSena: false,
        disparadorTipo: 'RELATIVO',
        concepto: 'A los 25 días de anticipo',
        presupuestoId: p.id,
      },
    ]);
    expect(cuotas[0].habilitadaEn).not.toBeNull();
    // La fecha fija es el vencimiento; la relativa se calcula al validar la seña (CA-3.4).
    expect(cuotas[1].fechaPrevista?.toISOString().slice(0, 10)).toBe(
      '2031-03-01',
    );
    expect(cuotas[4].fechaPrevista).toBeNull();
  });

  it('si el cliente abrió el link antes de aceptar, las cuotas se crean igual (eventos sin consumidor no traban la cola)', async () => {
    const { usuario, ficha } = await crearClienteConCuenta(ctx);
    const cliente = await iniciarSesion(ctx, usuario.email);
    const p = await api.obraLista({ clienteId: ficha.id });
    const { token } = await api.enviar(p.id);
    expect((await api.publico.ver(token)).status).toBe(200);
    const r = await api.publico.aceptar(
      token,
      { aceptaTerminos: true },
      cliente.auth,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const cuotas = await api.esperarCuotas(p.id);
    expect(cuotas).toHaveLength(1);
  });

  it('avisa al cliente que la seña está habilitada para pagar (CA-6.3)', async () => {
    const { usuario, cuotas } = await api.aceptada();
    const aviso = await esperarA(async () =>
      ctx.dobles.notificador.enviados.find(
        (m) =>
          m.tipo === 'CUOTA_HABILITADA' && m.datos.cuotaId === cuotas[0].id,
      ),
    );
    expect(aviso.para).toBe(usuario.email);
    expect(aviso.datos).toMatchObject({
      numero: 1,
      monto: '1000.00',
      moneda: 'ARS',
    });
  });

  it('con aceptación parcial espera la confirmación del plan (CA-10.4)', async () => {
    const { usuario, ficha } = await crearClienteConCuenta(ctx);
    const cliente = await iniciarSesion(ctx, usuario.email);
    const p = await api.encargoListo({ clienteId: ficha.id });
    const { token } = await api.enviar(p.id);
    const [cocina] = p.partidas;
    await api.publico.aceptar(
      token,
      { aceptaTerminos: true, partidas: [cocina.id] },
      cliente.auth,
    );
    await new Promise((r) => setTimeout(r, 800));
    expect(await api.cuotasDe(p.id)).toEqual([]);

    expect(
      (await api.post(`/presupuestos/${p.id}/confirmar-plan`, {})).status,
    ).toBe(200);
    const cuotas = await api.esperarCuotas(p.id);
    const plan = await ctx.prisma.cuotaPlan.findMany({
      where: { presupuestoId: p.id },
      orderBy: { numero: 'asc' },
    });
    expect(cuotas.map((c) => c.monto.toFixed(2))).toEqual(
      plan.map((c) => c.monto.toFixed(2)),
    );
    expect(cuotas[0].estado).toBe('HABILITADA');
  });

  it('el evento repetido no duplica las cuotas', async () => {
    const { p } = await api.aceptada(PLAN_COMPLETO);
    await ctx.app.get(CuotasService).materializar(p.id);
    expect(await api.cuotasDe(p.id)).toHaveLength(5);
  });

  it('un encargo en dólares cobra en dólares (CA-10.1)', async () => {
    const { usuario, ficha } = await crearClienteConCuenta(ctx);
    const cliente = await iniciarSesion(ctx, usuario.email);
    const p = await api.encargoListo({ clienteId: ficha.id, moneda: 'USD' });
    const { token } = await api.enviar(p.id);
    const r = await api.publico.aceptar(
      token,
      {
        aceptaTerminos: true,
        partidas: p.partidas.map((x: { id: string }) => x.id),
      },
      cliente.auth,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const [sena] = await api.esperarCuotas(p.id);
    expect(sena).toMatchObject({ moneda: 'USD', esSena: true });
  });
});
