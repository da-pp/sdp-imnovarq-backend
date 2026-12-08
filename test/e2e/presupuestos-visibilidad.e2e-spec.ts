// T011 (spec 003, RF-9 y RF-14; plan §4.4): cada perfil recibe su vista del
// presupuesto. Costo, margen y precios unitarios existen solo en la vista de
// la Arquitecta: se buscan en toda la respuesta, a cualquier profundidad.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearClienteConCuenta } from './apoyo/datos.js';
import {
  apiPresupuestos,
  clavesProhibidas,
  crearContacto,
} from './apoyo/presupuestos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

/** Orden estable para comparar listas de ids o de códigos de estado. */
const porOrden = (a: string | number, b: string | number) =>
  String(a).localeCompare(String(b));

describe('Visibilidad del presupuesto por perfil (plan §4.4)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiPresupuestos>;
  let obra: Record<string, any>;
  let encargo: Record<string, any>;
  let cliente: Sesion;
  let fichaId: string;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiPresupuestos(ctx, arq);
    const { usuario, ficha } = await crearClienteConCuenta(ctx);
    fichaId = ficha.id;
    cliente = await iniciarSesion(ctx, usuario.email);
    obra = await api.obraLista({ clienteId: ficha.id });
    await api.enviar(obra.id);
    encargo = await api.encargoListo({ clienteId: ficha.id });
    await api.enviar(encargo.id);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  const verComo = (s: Sesion, id: string) =>
    ctx.http().get(`/api/v1/presupuestos/${id}`).set(s.auth);

  it('la Arquitecta ve costos, precios unitarios y margen', async () => {
    const res = await verComo(arq, obra.id);
    expect(res.status).toBe(200);
    expect(res.body.ambientes[0].items[0]).toMatchObject({
      costoMo: '60.00',
      precioMo: '100.00',
    });
    expect(res.body.totales).toMatchObject({
      costo: '600.00',
      margen: '400.00',
      margenPct: '40.00',
    });
  });

  it('el cliente ve su presupuesto sin costos, márgenes ni precios unitarios (CA-14.1, CA-14.3)', async () => {
    const res = await verComo(cliente, obra.id);
    expect(res.status).toBe(200);
    expect(clavesProhibidas(res.body)).toEqual([]);
    expect(res.body.ambientes[0].items[0]).toMatchObject({
      descripcion: 'Demolición de revestimientos',
      cantidad: '10.000',
      unidad: 'm²',
    });
    expect(res.body.ambientes[0].subtotal).toBe('1000.00');
    expect(res.body.renglones.total).toBe('1000.00');
    expect(res.body.cuotas).toHaveLength(1);
  });

  it('en un encargo el cliente ve el precio global de cada partida (CA-14.2)', async () => {
    const res = await verComo(cliente, encargo.id);
    expect(clavesProhibidas(res.body)).toEqual([]);
    expect(res.body.partidas.map((p: { precio: string }) => p.precio)).toEqual([
      '1000.00',
      '2000.00',
      '3000.00',
    ]);
  });

  it('el cliente lista solo sus presupuestos y no ve los de otro', async () => {
    const lista = await ctx
      .http()
      .get('/api/v1/presupuestos')
      .set(cliente.auth);
    expect(lista.status).toBe(200);
    expect(lista.body.map((p: { id: string }) => p.id).sort(porOrden)).toEqual(
      [obra.id, encargo.id].sort(porOrden),
    );
    expect(clavesProhibidas(lista.body)).toEqual([]);

    const ajeno = await api.obraLista();
    esProblema(await verComo(cliente, ajeno.id), 404, 'NO_ENCONTRADO');
  });

  it('el cliente no ve borradores', async () => {
    const borrador = await api.obraLista({ clienteId: fichaId });
    esProblema(await verComo(cliente, borrador.id), 404, 'NO_ENCONTRADO');
  });

  it('un contacto adicional activo ve como el cliente; uno revocado, nada (002/T043)', async () => {
    const activo = await iniciarSesion(
      ctx,
      (await crearContacto(ctx, fichaId, 'SOLO_LECTURA')).email,
    );
    const res = await verComo(activo, obra.id);
    expect(res.status).toBe(200);
    expect(clavesProhibidas(res.body)).toEqual([]);

    const revocado = await crearContacto(ctx, fichaId, 'COMPLETO', 'REVOCADO');
    const sesion = await iniciarSesion(ctx, revocado.email).catch(() => null);
    // Sin vínculos activos el contacto no accede a nada (002, H21): el guard
    // de permisos lo frena antes de buscar el presupuesto.
    if (sesion) esProblema(await verComo(sesion, obra.id), 403, 'SIN_PERMISO');
  });

  it('Administración lee la versión cliente y el plan de cuotas de cualquier cliente', async () => {
    const adm = await sesionComo(ctx, 'ADMINISTRACION');
    const res = await verComo(adm, encargo.id);
    expect(res.status).toBe(200);
    expect(clavesProhibidas(res.body)).toEqual([]);
    expect(res.body.cuotas.map((c: { monto: string }) => c.monto)).toEqual([
      '4200.00',
      '1800.00',
    ]);
    esProblema(
      await ctx
        .http()
        .patch(`/api/v1/presupuestos/${obra.id}`)
        .set(adm.auth)
        .send({ objeto: 'x' }),
      403,
      'SIN_PERMISO',
    );
  });

  it.each(['DISENADOR', 'CONTRATISTA', 'SISTEMA'] as const)(
    '%s no accede a los presupuestos por esta API',
    async (perfil) => {
      const s = await sesionComo(ctx, perfil);
      esProblema(await verComo(s, obra.id), 403, 'SIN_PERMISO');
      esProblema(
        await ctx.http().get('/api/v1/presupuestos').set(s.auth),
        403,
        'SIN_PERMISO',
      );
    },
  );

  it('la vista pública por el link tampoco trae costos ni márgenes', async () => {
    const enviado = await api.obraLista();
    const { token } = await api.enviar(enviado.id);
    const res = await api.publico.ver(token);
    expect(res.status).toBe(200);
    expect(clavesProhibidas(res.body)).toEqual([]);
    // Ni ids internos del cliente (RNF: el link no expone ids internos).
    expect(JSON.stringify(res.body)).not.toContain(enviado.clienteId);
  });
});
