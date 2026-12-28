// Spec 009, T010: qué ve cada perfil (regla 1 de la spec, plan §6.4).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { apiMateriales } from './apoyo/materiales.js';
import { crearContacto } from './apoyo/presupuestos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

/** Todas las claves del JSON, a cualquier profundidad. */
function claves(v: unknown, acc = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) claves(x, acc);
  else if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      acc.add(k);
      claves(x, acc);
    }
  return acc;
}

const DINERO = [
  'monto',
  'moneda',
  'paga',
  'proveedor',
  'comprobante',
  'compra',
];

describe('Visibilidad de materiales por perfil (regla 1)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiMateriales>;
  let o: Awaited<ReturnType<typeof api.obraConCompra>>;
  let foto: string;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiMateriales(ctx, arq, adm);
    o = await api.obraConCompra();
    foto = await api.subirFotoEntrega(o.entregaId, o.contratista);
  });
  afterAll(() => ctx?.cerrar());

  it('Arquitecta: pedidos, compras con monto y entregas con fotos', async () => {
    const r = await api.get(`/obras/${o.obra.id}/materiales`);
    expect(r.status).toBe(200);
    expect(r.body.pedidos).toHaveLength(2);
    expect(r.body.compras[0]).toMatchObject({
      monto: '125000.50',
      moneda: 'ARS',
    });
    expect(r.body.entregas[0].fotos).toEqual([foto]);
  });

  it('Administración: compras en lectura, sin pedidos ni fotos de obra', async () => {
    const r = await api.get(`/obras/${o.obra.id}/materiales`, adm);
    expect(r.status).toBe(200);
    expect(r.body.pedidos).toEqual([]);
    expect(r.body.compras).toHaveLength(1);
    expect(claves(r.body.entregas).has('fotos')).toBe(false);
    const f = await ctx
      .http()
      .get(`/api/v1/materiales/entregas/${o.entregaId}/fotos/${foto}`)
      .set(adm.auth);
    expect(f.status).toBe(404);
  });

  it('Contratista: sus entregas sin ningún dato de dinero, a cualquier profundidad', async () => {
    const mias = await api.get('/mis-entregas', o.contratista);
    expect(mias.status).toBe(200);
    expect(mias.body.map((e: { id: string }) => e.id)).toContain(o.entregaId);
    const k = claves(mias.body);
    for (const c of DINERO) expect(k.has(c), c).toBe(false);
    const d = await api.get(
      `/materiales/entregas/${o.entregaId}`,
      o.contratista,
    );
    for (const c of DINERO) expect(claves(d.body).has(c), c).toBe(false);
    // Su pestaña Materiales: sus pedidos y entregas, sin compras ni dinero.
    const tab = await api.get(`/obras/${o.obra.id}/materiales`, o.contratista);
    expect(tab.status, JSON.stringify(tab.body)).toBe(200);
    expect(tab.body.pedidos).toHaveLength(2);
    expect(tab.body.compras).toEqual([]);
    expect(tab.body.entregas.map((e: { id: string }) => e.id)).toEqual([
      o.entregaId,
    ]);
    for (const c of DINERO.filter((x) => x !== 'compra'))
      expect(claves(tab.body.entregas).has(c), c).toBe(false);
    const ajeno = await sesionComo(ctx, 'CONTRATISTA');
    expect(
      (await api.get(`/obras/${o.obra.id}/materiales`, ajeno)).status,
    ).toBe(404);
    expect((await api.get('/compras', o.contratista)).status).toBe(403);
    const comp = await ctx
      .http()
      .get(`/api/v1/materiales/compras/${o.compraId}/comprobante`)
      .set(o.contratista.auth);
    expect(comp.status).toBe(403);
  });

  it('Cliente y contacto: no ven compras del estudio ni entregas que no reciben', async () => {
    const cliente = o.cliente as Sesion;
    const contacto = await iniciarSesion(
      ctx,
      (await crearContacto(ctx, o.obra.clienteId, 'COMPLETO')).email,
    );
    for (const s of [cliente, contacto]) {
      expect((await api.get(`/obras/${o.obra.id}/materiales`, s)).status).toBe(
        403,
      );
      expect((await api.get('/compras', s)).status).toBe(403);
      expect(
        (await api.get(`/materiales/entregas/${o.entregaId}`, s)).status,
      ).toBe(404);
      const mias = await api.get('/mis-entregas', s);
      expect(mias.status).toBe(200);
      expect(mias.body).toEqual([]);
    }
  });

  it('Cliente que recibe: ve la entrega sin montos ni pedidos', async () => {
    const otra = await api.obraConPedidos();
    for (const id of otra.pedidoIds) await api.aprobar(id);
    const r = await api.registrarCompra(otra.obra.id, {
      pedidoIds: otra.pedidoIds,
      proveedor: 'Corralón',
      monto: '10.00',
      moneda: 'USD',
      paga: 'ESTUDIO',
      entrega: {
        fecha: '2027-01-04',
        desde: '09:00',
        hasta: '12:00',
        recibe: 'CLIENTE',
      },
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const d = await api.get(
      `/materiales/entregas/${r.body.entrega.id}`,
      otra.cliente as Sesion,
    );
    expect(d.status).toBe(200);
    const k = claves(d.body);
    for (const c of [...DINERO, 'pedidos']) expect(k.has(c), c).toBe(false);
  });

  it('Diseñador: sin acceso a materiales', async () => {
    const dis = await sesionComo(ctx, 'DISENADOR');
    expect((await api.get(`/obras/${o.obra.id}/materiales`, dis)).status).toBe(
      403,
    );
    expect((await api.get('/compras', dis)).status).toBe(403);
    expect((await api.get('/mis-entregas', dis)).status).toBe(403);
  });
});
