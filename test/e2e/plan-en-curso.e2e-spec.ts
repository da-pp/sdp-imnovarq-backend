// T011 (spec 004, RF-7): con la obra en curso, la Arquitecta cambia montos,
// fechas o disparadores de las cuotas no pagadas; la suma sigue igual al
// total, cada versión queda en el historial y se avisa al cliente y a
// Administración.
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiCobros, PLAN_COMPLETO } from './apoyo/cobros.js';
import { crearUsuario } from './apoyo/datos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

type CuotaPlan = {
  numero: number;
  monto: string;
  disparadorTipo: string;
  disparadorValor?: unknown;
};

describe('Plan de cuotas en curso (RF-7)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiCobros>;

  /** El plan actual tal como lo devuelve la API, listo para editar. */
  const planActual = async (presupuestoId: string) => {
    const r = await api
      .como(arq)
      .get(`/presupuestos/${presupuestoId}/plan-en-curso`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body as {
      version: number;
      cuotas: (CuotaPlan & { estado: string; editable: boolean })[];
    };
  };

  const guardar = (
    presupuestoId: string,
    version: number,
    cuotas: CuotaPlan[],
    s = arq,
  ) =>
    api
      .como(s)
      .put(`/presupuestos/${presupuestoId}/plan-en-curso`, { version, cuotas });

  const sinEstado = (
    c: CuotaPlan & { estado?: string; editable?: boolean },
  ) => ({
    numero: c.numero,
    monto: c.monto,
    disparadorTipo: c.disparadorTipo,
    disparadorValor: c.disparadorValor ?? null,
  });

  /** Plan completo con la seña (400) pagada. */
  async function enCurso() {
    const a = await api.aceptada(PLAN_COMPLETO);
    await api.pagar(adm, a.cliente, a.cuotas[0]);
    return a;
  }

  beforeAll(async () => {
    ctx = await crearAppDePrueba({ reales: ['presupuestos', 'clientes'] });
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCobros(ctx, arq);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it('muestra el plan con qué cuotas se pueden editar', async () => {
    const { p } = await enCurso();
    const plan = await planActual(p.id);
    expect(plan.version).toBe(0);
    expect(
      plan.cuotas.map((c) => [c.numero, c.monto, c.estado, c.editable]),
    ).toEqual([
      [1, '400.00', 'PAGADA', false],
      [2, '200.00', 'PROGRAMADA', true],
      [3, '100.00', 'PROGRAMADA', true],
      [4, '100.00', 'PROGRAMADA', true],
      [5, '200.00', 'PROGRAMADA', true],
    ]);
  });

  it('cambia montos, fechas y disparadores manteniendo el total (CA-7.1)', async () => {
    const { p, cuotas } = await enCurso();
    const plan = await planActual(p.id);
    const nuevas = plan.cuotas.map(sinEstado);
    nuevas[1] = {
      ...nuevas[1],
      monto: '150.00',
      disparadorValor: { fecha: '2031-06-15' },
    };
    nuevas[2] = {
      ...nuevas[2],
      monto: '150.00',
      disparadorTipo: 'HITO_EVENTO',
      disparadorValor: { hito: 'Contra entrega' },
    };
    const res = await guardar(p.id, plan.version, nuevas);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.version).toBe(1);
    const c2 = await ctx.prisma.cuota.findUniqueOrThrow({
      where: { id: cuotas[1].id },
    });
    expect(c2.monto.toFixed(2)).toBe('150.00');
    expect(c2.fechaPrevista?.toISOString().slice(0, 10)).toBe('2031-06-15');
    expect(c2.concepto).toBe('El 15/06/2031');
    const c3 = await ctx.prisma.cuota.findUniqueOrThrow({
      where: { id: cuotas[2].id },
    });
    expect(c3).toMatchObject({
      disparadorTipo: 'HITO_EVENTO',
      concepto: 'Contra entrega',
    });
  });

  it('agrega una cuota nueva y quita una sin pagar', async () => {
    const { p } = await enCurso();
    const plan = await planActual(p.id);
    const nuevas = plan.cuotas.map(sinEstado).filter((c) => c.numero !== 4);
    nuevas.push({
      numero: 6,
      monto: '100.00',
      disparadorTipo: 'FECHA',
      disparadorValor: { fecha: '2032-01-10' },
    });
    const res = await guardar(p.id, plan.version, nuevas);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const numeros = (await api.cuotasDe(p.id)).map((c) => [c.numero, c.estado]);
    expect(numeros).toEqual([
      [1, 'PAGADA'],
      [2, 'PROGRAMADA'],
      [3, 'PROGRAMADA'],
      [5, 'PROGRAMADA'],
      [6, 'PROGRAMADA'],
    ]);
  });

  it('la suma debe seguir igualando el total (CA-7.1)', async () => {
    const { p } = await enCurso();
    const plan = await planActual(p.id);
    const nuevas = plan.cuotas.map(sinEstado);
    nuevas[1] = { ...nuevas[1], monto: '250.00' };
    esProblema(
      await guardar(p.id, plan.version, nuevas),
      409,
      'PLAN_NO_SUMA_TOTAL',
    );
  });

  it('las pagadas y en validación no se tocan (CA-7.1)', async () => {
    const { p, cliente, cuotas } = await enCurso();
    let plan = await planActual(p.id);
    const conSena = plan.cuotas.map(sinEstado);
    conSena[0] = { ...conSena[0], monto: '300.00' };
    conSena[1] = { ...conSena[1], monto: '300.00' };
    esProblema(
      await guardar(p.id, plan.version, conSena),
      409,
      'CUOTA_PAGADA_NO_EDITABLE',
    );
    esProblema(
      await guardar(
        p.id,
        plan.version,
        plan.cuotas.map(sinEstado).filter((c) => c.numero !== 1),
      ),
      409,
      'CUOTA_PAGADA_NO_EDITABLE',
    );
    // En validación: tampoco.
    await ctx.prisma.cuota.update({
      where: { id: cuotas[1].id },
      data: { estado: 'HABILITADA' },
    });
    await api.subirComprobante(cliente, cuotas[1].id, '200.00');
    plan = await planActual(p.id);
    expect(plan.cuotas[1]).toMatchObject({
      estado: 'EN_VALIDACION',
      editable: false,
    });
    const otra = plan.cuotas.map(sinEstado);
    otra[1] = { ...otra[1], monto: '100.00' };
    otra[2] = { ...otra[2], monto: '200.00' };
    esProblema(
      await guardar(p.id, plan.version, otra),
      409,
      'CUOTA_PAGADA_NO_EDITABLE',
    );
  });

  it('solo la seña es al aceptar', async () => {
    const { p } = await enCurso();
    const plan = await planActual(p.id);
    const nuevas = plan.cuotas.map(sinEstado);
    nuevas[1] = {
      ...nuevas[1],
      disparadorTipo: 'AL_ACEPTAR',
      disparadorValor: null,
    };
    esProblema(await guardar(p.id, plan.version, nuevas), 400, 'VALIDACION');
  });

  it('con otra edición en el medio, 409 (versión del plan)', async () => {
    const { p } = await enCurso();
    const plan = await planActual(p.id);
    const nuevas = plan.cuotas.map(sinEstado);
    nuevas[3] = {
      ...nuevas[3],
      disparadorValor: { hito: 'Fin de obra gruesa' },
    };
    expect((await guardar(p.id, plan.version, nuevas)).status).toBe(200);
    esProblema(
      await guardar(p.id, plan.version, nuevas),
      409,
      'CUOTA_MODIFICADA',
    );
  });

  it('conserva cada versión en el historial y avisa al cliente y a Administración (CA-7.2, CA-7.3)', async () => {
    const admin = await crearUsuario(ctx, { perfil: 'ADMINISTRACION' });
    const { p, usuario, cliente } = await enCurso();
    let plan = await planActual(p.id);
    let nuevas = plan.cuotas.map(sinEstado);
    nuevas[1] = { ...nuevas[1], monto: '150.00' };
    nuevas[2] = { ...nuevas[2], monto: '150.00' };
    await guardar(p.id, plan.version, nuevas);
    plan = await planActual(p.id);
    nuevas = plan.cuotas.map(sinEstado);
    nuevas[4] = {
      ...nuevas[4],
      disparadorValor: { dias: 40, desde: 'ANTICIPO' },
    };
    await guardar(p.id, plan.version, nuevas);

    const hist = await api
      .como(cliente)
      .get(`/presupuestos/${p.id}/plan-en-curso/historial`);
    expect(hist.status, JSON.stringify(hist.body)).toBe(200);
    expect(hist.body.map((h: { version: number }) => h.version)).toEqual([
      2, 1,
    ]);
    const v1 = hist.body[1];
    expect(v1.cambios).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          numero: 2,
          antes: expect.objectContaining({ monto: '200.00' }),
          despues: expect.objectContaining({ monto: '150.00' }),
        }),
        expect.objectContaining({
          numero: 3,
          antes: expect.objectContaining({ monto: '100.00' }),
          despues: expect.objectContaining({ monto: '150.00' }),
        }),
      ]),
    );
    expect(v1.cambios).toHaveLength(2);
    expect(v1.usuarioId).toBe(arq.usuarioId);

    for (const para of [usuario.email, admin.email])
      await esperarA(async () =>
        ctx.dobles.notificador.enviados.find(
          (m) =>
            m.tipo === 'PLAN_MODIFICADO' &&
            m.para === para &&
            m.datos.presupuestoId === p.id &&
            m.datos.version === 2,
        ),
      );
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: { accion: 'PLAN_MODIFICADO', entidadId: p.id },
      }),
    ).toBe(2);
  });

  it('solo la Arquitecta edita (matriz: plan-cuotas EDITAR); el cliente ajeno no ve el historial', async () => {
    const { p, cliente } = await enCurso();
    const plan = await planActual(p.id);
    for (const s of [adm, cliente])
      esProblema(
        await guardar(p.id, plan.version, plan.cuotas.map(sinEstado), s),
        403,
        'SIN_PERMISO',
      );
    const otro = await api.aceptada();
    esProblema(
      await api
        .como(otro.cliente)
        .get(`/presupuestos/${p.id}/plan-en-curso/historial`),
      404,
      'NO_ENCONTRADO',
    );
  });
});
