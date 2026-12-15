// T011 (spec 005, RF-8): la lista de obras, la carpeta y el dashboard, cada
// perfil con su alcance.
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import { apiObras } from './apoyo/obras.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

const API = '/api/v1';

describe('Carpeta, lista y dashboard de obras (RF-8)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiObras>;
  let a: Awaited<ReturnType<ReturnType<typeof apiObras>['obraCreada']>>;
  let b: Awaited<ReturnType<ReturnType<typeof apiObras>['obraCreada']>>;
  let dis: Sesion;

  const lista = (s: Sesion, q = '') =>
    ctx.http().get(`${API}/obras${q}`).set(s.auth);
  const carpeta = (s: Sesion, id: string) =>
    ctx.http().get(`${API}/obras/${id}`).set(s.auth);
  const ids = (r: { body: { id: string }[] }) => r.body.map((o) => o.id);

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiObras(ctx, arq, adm);
    a = await api.obraCreada();
    b = await api.obraCreada();
    const d = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    await ctx.prisma.obra.update({
      where: { id: a.obra.id },
      data: { disenadorId: d.id, tieneDiseno: true },
    });
    dis = await iniciarSesion(ctx, d.email);
    await ctx.prisma.obra.update({
      where: { id: b.obra.id },
      data: {
        estado: 'EN_CURSO',
        fechaInicio: new Date('2026-01-01'),
        fechaFinEstimada: new Date('2026-02-01'),
      },
    });
    await ctx.prisma.obra.update({
      where: { id: a.obra.id },
      data: { fechaFinEstimada: new Date('2031-06-01') },
    });
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it('la lista se filtra por estado y se ordena por fecha estimada de fin (CA-8.3)', async () => {
    const r = await lista(arq);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const orden = ids(r);
    expect(orden.indexOf(b.obra.id)).toBeLessThan(orden.indexOf(a.obra.id));
    expect(
      r.body.find((o: { id: string }) => o.id === b.obra.id),
    ).toMatchObject({
      nombre: expect.any(String),
      estado: 'EN_CURSO',
      cliente: expect.any(String),
      fechaFinEstimada: '2026-02-01',
    });
    const enCurso = await lista(arq, '?estado=EN_CURSO');
    expect(ids(enCurso)).toContain(b.obra.id);
    expect(ids(enCurso)).not.toContain(a.obra.id);
    expect((await lista(arq, '?estado=OTRA')).status).toBe(400);
  });

  it('cada perfil lista solo sus obras', async () => {
    expect(ids(await lista(a.cliente))).toEqual([a.obra.id]);
    expect(ids(await lista(dis))).toEqual([a.obra.id]);
    expect(ids(await lista(adm))).toEqual(
      expect.arrayContaining([a.obra.id, b.obra.id]),
    );
    const cont = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    expect((await lista(await iniciarSesion(ctx, cont.email))).body).toEqual(
      [],
    );
  });

  it('la carpeta trae el resumen y las pestañas del perfil (CA-8.1, CA-8.2)', async () => {
    const r = await carpeta(arq, a.obra.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.obra).toMatchObject({
      id: a.obra.id,
      estado: 'PENDIENTE_DE_INICIO',
    });
    expect(r.body.pestanas).toContain('DISENO');
    expect(r.body.resumen).toMatchObject({
      estado: 'PENDIENTE_DE_INICIO',
      // 007: sin tareas aprobadas, 0 % (null solo si no hay peso).
      avancePct: expect.toBeOneOf(['0.00', null]),
      fechaFinEstimada: '2031-06-01',
      pendientes: { checklist: 6 },
    });
    expect(r.body.resumen.pagos).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          moneda: 'ARS',
          pagado: expect.stringMatching(/^\d+\.\d{2}$/),
        }),
      ]),
    );
    expect(Array.isArray(r.body.resumen.proximosHitos)).toBe(true);

    const c = await carpeta(a.cliente, a.obra.id);
    expect(c.status).toBe(200);
    expect(c.body.pestanas).not.toContain('TAREAS');
    expect(c.body.resumen.pagos).toBeDefined();

    const d = await carpeta(dis, a.obra.id);
    expect(d.status).toBe(200);
    expect(d.body.resumen.pagos).toBeUndefined();
    expect(d.body.obra.clienteId).toBeUndefined();

    expect((await carpeta(b.cliente, a.obra.id)).status).toBe(404);
    expect((await carpeta(dis, b.obra.id)).status).toBe(404);
  });

  it('dashboard global de la Arquitecta (CA-8.4)', async () => {
    const r = await ctx.http().get(`${API}/dashboard`).set(arq.auth);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.porEstado.EN_CURSO).toBeGreaterThanOrEqual(1);
    expect(r.body.porEstado.PENDIENTE_DE_INICIO).toBeGreaterThanOrEqual(1);
    // b está en curso con fin estimado pasado: atrasada.
    expect(r.body.atrasadas.map((o: { id: string }) => o.id)).toContain(
      b.obra.id,
    );
    expect(r.body.cobrosVencidos).toEqual(expect.any(Array));
    expect(r.body).toHaveProperty('incidenciasAbiertas');
    for (const s of [adm, a.cliente, dis])
      expect(
        (await ctx.http().get(`${API}/dashboard`).set(s.auth)).status,
      ).toBe(403);
  });
});
