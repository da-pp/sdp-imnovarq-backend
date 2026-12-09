// T007 (spec 004, RF-3): la seña validada por su total emite SenaValidada
// (o AdicionalValidado si el presupuesto es un adicional de una obra) y fija
// las fechas de las cuotas con plazo relativo al anticipo.
import { randomUUID } from 'node:crypto';
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { apiCobros, PLAN_COMPLETO } from './apoyo/cobros.js';
import { eventosOutbox } from './apoyo/presupuestos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('La seña dispara la obra (RF-3)', () => {
  let ctx: Contexto;
  let adm: Sesion;
  let api: ReturnType<typeof apiCobros>;

  const eventos = async (topic: string, presupuestoId: string) =>
    (await eventosOutbox(ctx, topic)).filter(
      (e) => e.presupuestoId === presupuestoId,
    );

  beforeAll(async () => {
    ctx = await crearAppDePrueba({ reales: ['presupuestos', 'clientes'] });
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCobros(ctx, arq);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it('validar la seña por su total emite SenaValidada una vez (CA-3.1, CA-3.2)', async () => {
    const { p, cliente, cuotas } = await api.aceptada();
    expect(await eventos('cobros.sena-validada', p.id)).toEqual([]);
    await api.pagar(adm, cliente, cuotas[0]);
    expect(await eventos('cobros.sena-validada', p.id)).toEqual([
      { presupuestoId: p.id, cuotaId: cuotas[0].id },
    ]);
    expect(await eventos('cobros.adicional-validado', p.id)).toEqual([]);
  });

  it('con lo recibido insuficiente no hay obra (CA-3.2)', async () => {
    const { p, cliente, cuotas } = await api.aceptada();
    const comp = await api.subirComprobante(cliente, cuotas[0].id, '500.00');
    const r = await api.validarCuota(adm, cuotas[0].id, {
      montoRecibido: '500.00',
      comprobantes: [comp.id],
    });
    expect(r.status).toBe(409);
    expect(await eventos('cobros.sena-validada', p.id)).toEqual([]);
  });

  it('pagar otra cuota no vuelve a disparar la obra', async () => {
    const { p, cliente, cuotas } = await api.aceptada(PLAN_COMPLETO);
    await api.pagar(adm, cliente, cuotas[0]);
    await ctx.prisma.cuota.update({
      where: { id: cuotas[1].id },
      data: { estado: 'HABILITADA', habilitadaEn: new Date() },
    });
    await api.pagar(adm, cliente, cuotas[1]);
    expect(await eventos('cobros.sena-validada', p.id)).toHaveLength(1);
  });

  it('en un adicional emite AdicionalValidado con la obra (CA-3.3)', async () => {
    const obraId = randomUUID();
    const { p, cliente, cuotas } = await api.aceptada(undefined, (id) =>
      ctx.prisma.presupuesto.update({ where: { id }, data: { obraId } }),
    );
    expect(cuotas[0].obraId).toBe(obraId);
    await api.pagar(adm, cliente, cuotas[0]);
    expect(await eventos('cobros.adicional-validado', p.id)).toEqual([
      { presupuestoId: p.id, obraId, cuotaId: cuotas[0].id },
    ]);
    expect(await eventos('cobros.sena-validada', p.id)).toEqual([]);
  });

  it('fija la fecha de las cuotas relativas desde la acreditación de la seña (CA-3.4)', async () => {
    const { cliente, cuotas } = await api.aceptada(PLAN_COMPLETO);
    await api.pagar(adm, cliente, cuotas[0], '2026-12-08');
    const relativa = await ctx.prisma.cuota.findUniqueOrThrow({
      where: { id: cuotas[4].id },
    });
    // 25 días desde el 08/12/2026.
    expect(relativa.fechaPrevista?.toISOString().slice(0, 10)).toBe(
      '2027-01-02',
    );
    expect(relativa.estado).toBe('PROGRAMADA');
    // Las de fecha fija y por hito no cambian.
    const fija = await ctx.prisma.cuota.findUniqueOrThrow({
      where: { id: cuotas[1].id },
    });
    expect(fija.fechaPrevista?.toISOString().slice(0, 10)).toBe('2031-03-01');
    const hito = await ctx.prisma.cuota.findUniqueOrThrow({
      where: { id: cuotas[2].id },
    });
    expect(hito.fechaPrevista).toBeNull();
  });
});
