// T012 (spec 003, RF-10): plan de cuotas con disparadores, seña obligatoria,
// suma igual al total y envío bloqueado si no suma.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiPresupuestos } from './apoyo/presupuestos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Plan de cuotas (RF-10)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiPresupuestos>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiPresupuestos(ctx, arq);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  /** Obra de $1.000 sin plan. */
  async function obraSinPlan() {
    const p = await api.crear();
    const amb = await api.ambiente(p.id);
    const r = await api.rubro();
    await api.item(p.id, amb.id, {
      rubroId: r.id,
      descripcion: 'x',
      unidad: 'gl',
      cantidad: '1',
      costoMo: '600',
      precioMo: '1000',
      costoMat: '0',
      precioMat: '0',
    });
    return p;
  }

  it('acepta montos o porcentajes y todos los tipos de disparador (CA-10.1)', async () => {
    const p = await obraSinPlan();
    const res = await api.plan(p.id, [
      { numero: 1, porcentaje: '40', disparadorTipo: 'AL_ACEPTAR' },
      {
        numero: 2,
        monto: '200.00',
        disparadorTipo: 'FECHA',
        disparadorValor: { fecha: '2031-03-01' },
      },
      {
        numero: 3,
        monto: '100.00',
        disparadorTipo: 'HITO_CRONOGRAMA',
        disparadorValor: { hito: 'Fin de instalaciones' },
      },
      {
        numero: 4,
        monto: '100.00',
        disparadorTipo: 'HITO_EVENTO',
        disparadorValor: { hito: 'Fin de fabricación' },
      },
      {
        numero: 5,
        porcentaje: '20',
        disparadorTipo: 'RELATIVO',
        disparadorValor: { dias: 25, desde: 'ANTICIPO' },
      },
    ]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.cuotas.map((c: { monto: string }) => c.monto)).toEqual([
      '400.00',
      '200.00',
      '100.00',
      '100.00',
      '200.00',
    ]);
    expect(res.body.planValido).toBe(true);
  });

  it('con porcentajes, los montos siguen al total si cambian los ítems', async () => {
    const p = await obraSinPlan();
    await api.plan(p.id, [
      { numero: 1, porcentaje: '70', disparadorTipo: 'AL_ACEPTAR' },
      {
        numero: 2,
        porcentaje: '30',
        disparadorTipo: 'FECHA',
        disparadorValor: { fecha: '2031-03-01' },
      },
    ]);
    await api.patch(`/presupuestos/${p.id}`, { pctImprevistos: '10' });
    const res = await api.get(`/presupuestos/${p.id}`);
    expect(res.body.totales.total).toBe('1100.00');
    expect(res.body.cuotas.map((c: { monto: string }) => c.monto)).toEqual([
      '770.00',
      '330.00',
    ]);
  });

  it('un plan que no suma el total se guarda, pero avisa y bloquea el envío (CA-10.3)', async () => {
    const p = await obraSinPlan();
    const res = await api.plan(p.id, [
      { numero: 1, monto: '500', disparadorTipo: 'AL_ACEPTAR' },
      {
        numero: 2,
        monto: '300',
        disparadorTipo: 'FECHA',
        disparadorValor: { fecha: '2031-03-01' },
      },
    ]);
    expect(res.status).toBe(200);
    expect(res.body.planValido).toBe(false);
    expect(res.body.erroresPlan).toEqual([
      { codigo: 'PLAN_NO_SUMA_TOTAL', suma: '800.00', total: '1000.00' },
    ]);

    const envio = await api.post(`/presupuestos/${p.id}/enviar`);
    esProblema(envio, 409, 'PLAN_NO_SUMA_TOTAL');
    expect((await api.get(`/presupuestos/${p.id}`)).body.estado).toBe(
      'BORRADOR',
    );
  });

  it('sin plan no se puede enviar', async () => {
    const p = await obraSinPlan();
    esProblema(
      await api.post(`/presupuestos/${p.id}/enviar`),
      409,
      'PLAN_NO_SUMA_TOTAL',
    );
  });

  it('si cambia el total, un plan con montos fijos deja de ser válido', async () => {
    const p = await obraSinPlan();
    await api.plan(p.id, [
      { numero: 1, monto: '1000', disparadorTipo: 'AL_ACEPTAR' },
    ]);
    await api.patch(`/presupuestos/${p.id}`, { pctImprevistos: '5' });
    const res = await api.get(`/presupuestos/${p.id}`);
    expect(res.body.planValido).toBe(false);
  });

  it('la cuota 1 es siempre la seña, al aceptar (CA-10.2)', async () => {
    const p = await obraSinPlan();
    esProblema(
      await api.plan(p.id, [
        {
          numero: 1,
          monto: '1000',
          disparadorTipo: 'FECHA',
          disparadorValor: { fecha: '2031-01-01' },
        },
      ]),
      400,
      'SENA_REQUERIDA',
    );
  });

  it.each([
    [{ numero: 1, disparadorTipo: 'AL_ACEPTAR' }, 'sin monto ni porcentaje'],
    [
      {
        numero: 1,
        monto: '10',
        porcentaje: '10',
        disparadorTipo: 'AL_ACEPTAR',
      },
      'monto y porcentaje a la vez',
    ],
    [
      { numero: 1, porcentaje: '120', disparadorTipo: 'AL_ACEPTAR' },
      'porcentaje mayor a 100',
    ],
    [
      { numero: 1, monto: '-5', disparadorTipo: 'AL_ACEPTAR' },
      'monto negativo',
    ],
    [
      { numero: 1, monto: '5', disparadorTipo: 'CUANDO_SEA' },
      'disparador inexistente',
    ],
  ] as [Record<string, unknown>, string][])(
    'rechaza %j (%s)',
    async (cuota) => {
      const p = await obraSinPlan();
      esProblema(await api.plan(p.id, [cuota]), 400, 'VALIDACION');
    },
  );

  it.each([
    [{ disparadorTipo: 'FECHA', disparadorValor: {} }, 'fecha sin fecha'],
    [
      { disparadorTipo: 'RELATIVO', disparadorValor: { dias: 0 } },
      'plazo relativo en cero',
    ],
    [{ disparadorTipo: 'HITO_EVENTO', disparadorValor: {} }, 'hito sin nombre'],
  ] as [Record<string, unknown>, string][])(
    'valida el valor del disparador: %j (%s)',
    async (cuota2) => {
      const p = await obraSinPlan();
      esProblema(
        await api.plan(p.id, [
          { numero: 1, monto: '500', disparadorTipo: 'AL_ACEPTAR' },
          { numero: 2, monto: '500', ...cuota2 },
        ]),
        400,
        'VALIDACION',
      );
    },
  );

  it('Administración lee el plan, pero no lo edita (permisos.md: plan de cuotas L)', async () => {
    const p = await obraSinPlan();
    await api.planSimple(p.id);
    await api.enviar(p.id);
    const adm = await sesionComo(ctx, 'ADMINISTRACION');
    const res = await ctx
      .http()
      .get(`/api/v1/presupuestos/${p.id}`)
      .set(adm.auth);
    expect(res.body.cuotas).toEqual([
      expect.objectContaining({ numero: 1, monto: '1000.00' }),
    ]);
    esProblema(
      await ctx
        .http()
        .put(`/api/v1/presupuestos/${p.id}/cuotas`)
        .set(adm.auth)
        .send({ cuotas: [] }),
      403,
      'SIN_PERMISO',
    );
  });

  // T049 (H17): aunque la fila quede en true en la base, manda el código.
  it('con la matriz forzada, Administración tampoco edita ni confirma el plan', async () => {
    const p = await obraSinPlan();
    const fila = {
      perfil: 'ADMINISTRACION',
      recurso: 'plan-cuotas',
      accion: 'EDITAR',
    } as const;
    // La fila puede no existir todavía si este archivo corre solo.
    const antes = await ctx.prisma.permiso.findUnique({
      where: { perfil_recurso_accion: fila },
    });
    await ctx.prisma.permiso.upsert({
      where: { perfil_recurso_accion: fila },
      create: { ...fila, permitido: true, editable: true },
      update: { permitido: true, editable: true },
    });
    try {
      const adm = await sesionComo(ctx, 'ADMINISTRACION');
      for (const pedido of [
        ctx
          .http()
          .put(`/api/v1/presupuestos/${p.id}/cuotas`)
          .send({ cuotas: [] }),
        ctx.http().post(`/api/v1/presupuestos/${p.id}/confirmar-plan`).send({}),
      ])
        esProblema(await pedido.set(adm.auth), 403, 'SIN_PERMISO');
    } finally {
      if (antes)
        await ctx.prisma.permiso.update({
          where: { perfil_recurso_accion: fila },
          data: { permitido: antes.permitido, editable: antes.editable },
        });
      else
        await ctx.prisma.permiso.delete({
          where: { perfil_recurso_accion: fila },
        });
    }
  });
});
