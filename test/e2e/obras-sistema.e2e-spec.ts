// T031 (spec 005, §3 y permisos.md fila 21): Sis ve solo el total del
// presupuesto de las obras iniciadas, por moneda; nada más de las obras.
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { apiObras } from './apoyo/obras.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

const API = '/api/v1';

describe('Vista de Sis de las obras (T031)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let sis: Sesion;
  let api: ReturnType<typeof apiObras>;

  const totales = (s: Sesion) =>
    ctx.http().get(`${API}/totales-obras-iniciadas`).set(s.auth);
  const totalPlan = async (presupuestoId: string) =>
    (await ctx.prisma.cuota.findMany({ where: { presupuestoId } })).reduce(
      (a, c) => a + Number(c.monto),
      0,
    );

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    sis = await sesionComo(ctx, 'SISTEMA');
    api = apiObras(ctx, arq, adm);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it('suma el plan de las obras que ya se iniciaron, por moneda', async () => {
    const antes = await totales(sis);
    expect(antes.status, JSON.stringify(antes.body)).toBe(200);
    const base = Number(
      antes.body.find((t: { moneda: string }) => t.moneda === 'ARS')?.total ??
        0,
    );
    const baseObras =
      antes.body.find((t: { moneda: string }) => t.moneda === 'ARS')?.obras ??
      0;

    const iniciada = await api.obraCreada();
    await ctx.prisma.obra.update({
      where: { id: iniciada.obra.id },
      data: { estado: 'EN_CURSO', fechaInicio: new Date() },
    });
    await api.obraCreada(); // pendiente de inicio: no cuenta

    const r = await totales(sis);
    const ars = r.body.find((t: { moneda: string }) => t.moneda === 'ARS');
    expect(ars.obras).toBe(baseObras + 1);
    expect(Number(ars.total)).toBeCloseTo(
      base + (await totalPlan(iniciada.presupuesto.id)),
      2,
    );
    expect(ars.total).toMatch(/^\d+\.\d{2}$/);
  });

  it('Sis no ve las obras en sí; solo Sis y la Arquitecta ven el total', async () => {
    expect((await ctx.http().get(`${API}/obras`).set(sis.auth)).status).toBe(
      403,
    );
    expect((await totales(arq)).status).toBe(200);
    expect((await totales(adm)).status).toBe(403);
  });
});
