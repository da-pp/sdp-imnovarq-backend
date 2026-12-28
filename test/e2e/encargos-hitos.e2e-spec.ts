// Spec 014, T005: hitos de evento del encargo (CA-3.1, H8, N-069). No hay
// endpoint nuevo: la vista del encargo trae las cuotas de hito de evento con
// `puedoMarcarHito` y Administración las marca con `POST
// /cuotas/{id}/hito-cumplido` de la 004, que la habilita y avisa al cliente.
// Recibir la entrega no habilita sola la cuota "contra entrega".
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import {
  apiEncargos,
  HITO_ENTREGA,
  HITO_FABRICACION,
} from './apoyo/encargos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Encargos: hitos de fabricación y entrega (CA-3.1)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiEncargos>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiEncargos(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  const estado = async (cuotaId: string) =>
    (await ctx.prisma.cuota.findUniqueOrThrow({ where: { id: cuotaId } }))
      .estado;

  /** Cuota del plan del encargo por su hito. */
  const cuotaDe = (
    cuotas: { id: string; disparadorValor: unknown }[],
    hito: string,
  ) => {
    const c = cuotas.find(
      (x) => (x.disparadorValor as { hito?: string } | null)?.hito === hito,
    );
    if (!c) throw new Error(`sin cuota de «${hito}»`);
    return c;
  };

  it('la vista trae las cuotas de hito de evento; solo Administración puede marcarlas (puedoMarcarHito)', async () => {
    const e = await api.encargoPrincipal();
    const fab = cuotaDe(e.cuotas, HITO_FABRICACION);
    const deAdm = await api.vista(e.encargo.id, adm);
    expect(deAdm.cuotas?.find((c) => c.id === fab.id)).toMatchObject({
      disparadorTipo: 'HITO_EVENTO',
      hito: HITO_FABRICACION,
      puedoMarcarHito: true,
    });
    expect(deAdm.puedo).toMatchObject({ marcarHito: true });
    const deArq = await api.vista(e.encargo.id, arq);
    expect(deArq.cuotas?.find((c) => c.id === fab.id)).toMatchObject({
      puedoMarcarHito: false,
    });
    // El cliente ve su plan, sin acciones del estudio.
    const deCli = await api.vista(e.encargo.id, e.cliente);
    expect(deCli.cuotas?.map((c) => c.numero)).toEqual([1, 2, 3]);
    expect(JSON.stringify(deCli.cuotas)).not.toContain('puedoMarcarHito');
  });

  it('Administración marca "fin de fabricación" con el endpoint de la 004: la cuota queda HABILITADA y el cliente recibe el aviso (CA-3.1)', async () => {
    const e = await api.encargoPrincipal();
    const fab = cuotaDe(e.cuotas, HITO_FABRICACION);
    const r = await api.hitoCumplido(fab.id, adm);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ id: fab.id, estado: 'HABILITADA' });
    await api.esperarEmail(
      e.usuario.email,
      'CUOTA_HABILITADA',
      'cuotaId',
      fab.id,
    );
    const v = await api.vista(e.encargo.id, adm);
    expect(v.cuotas?.find((c) => c.id === fab.id)).toMatchObject({
      estado: 'HABILITADA',
      puedoMarcarHito: false,
    });
  });

  it('el Diseñador y el cliente no marcan hitos (403); el Diseñador no ve cuotas (CA-3.1, CA-4.2)', async () => {
    const e = await api.encargoPrincipal();
    const dis = await sesionComo(ctx, 'DISENADOR');
    await ctx.prisma.obra.update({
      where: { id: e.obra.id },
      data: { disenadorId: dis.usuarioId, tieneDiseno: true },
    });
    const fab = cuotaDe(e.cuotas, HITO_FABRICACION);
    for (const s of [dis, e.cliente])
      esProblema(await api.hitoCumplido(fab.id, s), 403, 'SIN_PERMISO');
    expect(await estado(fab.id)).not.toBe('HABILITADA');
    const v = await api.vista(e.encargo.id, dis);
    expect(v.cuotas).toBeUndefined();
  });

  it('recibir la entrega no habilita sola la cuota "contra entrega": la habilita Administración (H8)', async () => {
    const e = await api.encargoPrincipal();
    const entrega = cuotaDe(e.cuotas, HITO_ENTREGA);
    const antes = await estado(entrega.id);
    expect(antes).not.toBe('HABILITADA');
    const r = await api.recibir(e.encargo.id, {}, adm);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    await new Promise((ok) => setTimeout(ok, 1_000));
    expect(await estado(entrega.id)).toBe(antes);
    expect(
      api.emails(e.usuario.email, 'CUOTA_HABILITADA', 'cuotaId', entrega.id),
    ).toEqual([]);
    const v = await api.vista(e.encargo.id, adm);
    expect(v.cuotas?.find((c) => c.id === entrega.id)).toMatchObject({
      puedoMarcarHito: true,
    });
    const h = await api.hitoCumplido(entrega.id, adm);
    expect(h.status, JSON.stringify(h.body)).toBe(200);
    expect(await estado(entrega.id)).toBe('HABILITADA');
  });
});
