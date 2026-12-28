// Spec 009, T010: compras directas del cliente (RF-7).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiMateriales } from './apoyo/materiales.js';
import { crearContacto } from './apoyo/presupuestos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

describe('Compras directas del cliente (RF-7)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiMateriales>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiMateriales(ctx, arq, await sesionComo(ctx, 'ADMINISTRACION'));
  });
  afterAll(() => ctx?.cerrar());

  const directa = (extra: object = {}) => ({
    id: crypto.randomUUID(),
    proveedor: 'Sanitarios Norte',
    descripcion: 'Inodoro y bidet',
    fecha: '2027-01-05',
    desde: '14:00',
    hasta: '16:00',
    ...extra,
  });

  it('el cliente registra su compra: solo se agenda la entrega, sin monto, y le avisa a la Arquitecta (CA-7.1, CA-7.2)', async () => {
    const o = await api.obraConPedidos();
    const cliente = o.cliente as Sesion;
    esProblema(
      await api.post(
        `/obras/${o.obra.id}/compras-directas`,
        directa({ monto: '100' }),
        cliente,
      ),
      400,
      'VALIDACION',
    );
    const facturaId = await api.subirArchivo(
      'compra-directa-factura',
      o.obra.id,
      cliente,
      PDF,
      'factura.pdf',
      'application/pdf',
    );
    const cuerpo = directa({ facturaId });
    const r = await api.post(
      `/obras/${o.obra.id}/compras-directas`,
      cuerpo,
      cliente,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({
      id: cuerpo.id,
      tipo: 'DIRECTA',
      estado: 'EN_TRANSITO',
      recibe: 'CLIENTE',
      fecha: '2027-01-05',
      descripcion: 'Inodoro y bidet',
    });
    expect(JSON.stringify(r.body)).not.toMatch(/monto|moneda/);
    // Idempotente por id.
    const otra = await api.post(
      `/obras/${o.obra.id}/compras-directas`,
      cuerpo,
      cliente,
    );
    expect(otra.status).toBe(201);
    expect(
      await ctx.prisma.entregaMaterial.count({ where: { id: cuerpo.id } }),
    ).toBe(1);

    await esperarA(
      async () =>
        ctx.dobles.notificador.de(arq.email, 'COMPRA_DIRECTA_REGISTRADA')
          .length > 0,
    );
    const mat = await api.get(`/obras/${o.obra.id}/materiales`);
    expect(mat.body.entregas.map((e: { id: string }) => e.id)).toContain(
      cuerpo.id,
    );
    for (const s of [arq, cliente]) {
      const f = await ctx
        .http()
        .get(`/api/v1/materiales/entregas/${cuerpo.id}/factura`)
        .set(s.auth);
      expect(f.status).toBe(200);
      expect(f.headers['content-type']).toContain('application/pdf');
    }
    const mias = await api.get('/mis-entregas', cliente);
    expect(mias.body.map((e: { id: string }) => e.id)).toEqual([cuerpo.id]);
  });

  it('el cliente recibe su compra con foto; la Arquitecta también puede (CA-7.1)', async () => {
    const o = await api.obraConPedidos();
    const cliente = o.cliente as Sesion;
    const cuerpo = directa();
    await api.post(`/obras/${o.obra.id}/compras-directas`, cuerpo, cliente);
    const foto = await api.subirFotoEntrega(cuerpo.id, cliente);
    const r = await api.recibir(cuerpo.id, cliente, {
      resultado: 'RECIBIDO',
      fotoIds: [foto],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.estado).toBe('RECIBIDO');
  });

  it('la compra directa se recibe con faltantes en texto libre, sin reposición (CA-7.1, T029)', async () => {
    const o = await api.obraConPedidos();
    const cliente = o.cliente as Sesion;
    const cuerpo = directa();
    await api.post(`/obras/${o.obra.id}/compras-directas`, cuerpo, cliente);
    const foto = await api.subirFotoEntrega(cuerpo.id, cliente);
    esProblema(
      await api.recibir(cuerpo.id, cliente, {
        resultado: 'CON_FALTANTES',
        fotoIds: [foto],
        faltantes: [{ pedidoId: crypto.randomUUID(), detalle: 'x' }],
      }),
      400,
      'VALIDACION',
    );
    const r = await api.recibir(cuerpo.id, cliente, {
      resultado: 'CON_FALTANTES',
      fotoIds: [foto],
      faltantes: [{ detalle: 'El bidet llegó roto' }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      estado: 'CON_FALTANTES',
      faltantesDetalle: 'El bidet llegó roto',
    });
    expect(
      await ctx.prisma.entregaMaterial.count({
        where: { origenEntregaId: cuerpo.id },
      }),
    ).toBe(0);
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(arq.email, 'ENTREGA_CON_FALTANTES').length >
        0,
    );
  });

  it('el contacto Completo registra; el de Solo lectura recibe 403 (regla 1)', async () => {
    const o = await api.obraConPedidos();
    const completo = await iniciarSesion(
      ctx,
      (await crearContacto(ctx, o.obra.clienteId, 'COMPLETO')).email,
    );
    const lectura = await iniciarSesion(
      ctx,
      (await crearContacto(ctx, o.obra.clienteId, 'SOLO_LECTURA')).email,
    );
    const r = await api.post(
      `/obras/${o.obra.id}/compras-directas`,
      directa(),
      completo,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    esProblema(
      await api.post(
        `/obras/${o.obra.id}/compras-directas`,
        directa(),
        lectura,
      ),
      403,
      'SIN_PERMISO',
    );
    // Solo lectura la ve igual.
    const mias = await api.get('/mis-entregas', lectura);
    expect(mias.body.map((e: { id: string }) => e.id)).toContain(r.body.id);
  });

  it('otro cliente no puede registrar en una obra ajena (404)', async () => {
    const o = await api.obraConPedidos();
    const ajeno = await api.obraConPedidos();
    esProblema(
      await api.post(
        `/obras/${o.obra.id}/compras-directas`,
        directa(),
        ajeno.cliente as Sesion,
      ),
      404,
      'NO_ENCONTRADO',
    );
  });
});
