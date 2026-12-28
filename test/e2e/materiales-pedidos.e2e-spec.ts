// Spec 009, T006: pedidos del contratista (RF-1) y revisión de la Arquitecta (RF-2).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiMateriales } from './apoyo/materiales.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Pedidos de material (RF-1, RF-2)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiMateriales>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiMateriales(ctx, arq, await sesionComo(ctx, 'ADMINISTRACION'));
  });
  afterAll(() => ctx?.cerrar());

  it('al aceptar, los pedidos quedan en Pedido con su nota y la Arquitecta recibe un aviso (CA-1.1, CA-1.2)', async () => {
    const { tareaId, contratista, pedidoIds } = await api.obraConPedidos();
    const r = await api.get(
      `/mis-pedidos-material?tareaId=${tareaId}`,
      contratista,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toHaveLength(2);
    expect(r.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: pedidoIds[0],
          material: 'Látex',
          cantidad: '4',
          unidad: 'latas',
          fechaNecesaria: '2027-01-04',
          nota: 'Blanco mate',
          estado: 'PEDIDO',
          motivoRechazo: null,
        }),
      ]),
    );
    expect(JSON.stringify(r.body)).not.toMatch(/monto|moneda|proveedor/i);
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(arq.email, 'PEDIDOS_MATERIAL_NUEVOS').length >
        0,
    );
  });

  it('pide más después de aceptar; el mismo id no duplica; otro contratista no ve la tarea (CA-1.1)', async () => {
    const { tareaId, contratista } = await api.obraConPedidos();
    const extra = api.pedido('Cinta', { cantidad: '2', unidad: 'rollos' });
    const r = await api.post(
      `/tareas/${tareaId}/pedidos-material`,
      { pedidos: [extra] },
      contratista,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.pedidos).toEqual([
      expect.objectContaining({ id: extra.id, estado: 'PEDIDO' }),
    ]);
    const otra = await api.post(
      `/tareas/${tareaId}/pedidos-material`,
      { pedidos: [extra] },
      contratista,
    );
    expect(otra.status).toBe(201);
    expect(
      await ctx.prisma.pedidoMaterialTarea.count({ where: { tareaId } }),
    ).toBe(3);

    const ajeno = await sesionComo(ctx, 'CONTRATISTA');
    esProblema(
      await api.post(
        `/tareas/${tareaId}/pedidos-material`,
        { pedidos: [api.pedido('X')] },
        ajeno,
      ),
      404,
      'NO_ENCONTRADO',
    );
    esProblema(
      await api.get(`/mis-pedidos-material?tareaId=${tareaId}`, ajeno),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('antes de aceptar no se piden materiales sueltos (H16); datos inválidos → 400', async () => {
    const { tareaId, contratista } = await api.obraAsignada();
    esProblema(
      await api.post(
        `/tareas/${tareaId}/pedidos-material`,
        { pedidos: [api.pedido('X')] },
        contratista,
      ),
      409,
      'TRANSICION_INVALIDA',
    );
    const o = await api.obraConPedidos();
    esProblema(
      await api.post(
        `/tareas/${o.tareaId}/pedidos-material`,
        { pedidos: [api.pedido('X', { cantidad: '0' })] },
        o.contratista,
      ),
      400,
      'VALIDACION',
    );
    esProblema(
      await api.post(
        `/tareas/${o.tareaId}/pedidos-material`,
        { pedidos: [api.pedido('X', { nota: 'x'.repeat(501) })] },
        o.contratista,
      ),
      400,
      'VALIDACION',
    );
  });

  it('sugiere los ítems de la tarea como materiales (CA-1.1)', async () => {
    const { tareaId, contratista } = await api.obraConPedidos();
    const r = await api.get(
      `/tareas/${tareaId}/sugerencias-material`,
      contratista,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.length).toBeGreaterThan(0);
    expect(r.body[0]).toEqual({
      material: expect.any(String),
      unidad: expect.any(String),
    });
    expect(JSON.stringify(r.body)).not.toMatch(/precio|costo/i);
  });

  it('en un encargo sugiere lo que incluye la partida (CA-1.1, T028)', async () => {
    const o = await api.obraConPedidos();
    const partida = await ctx.prisma.partida.create({
      data: {
        presupuestoId: o.presupuesto.id,
        numero: 93,
        titulo: 'Placard del dormitorio',
        vinietas: ['Placard de melamina'],
        incluye: ['Herrajes', 'Correderas'],
        noIncluye: [],
        costo: '50',
        precio: '100',
        estado: 'ACEPTADA',
      },
    });
    await ctx.prisma.tareaItem.deleteMany({ where: { tareaId: o.tareaId } });
    await ctx.prisma.tarea.update({
      where: { id: o.tareaId },
      data: { partidaId: partida.id },
    });
    const r = await api.get(
      `/tareas/${o.tareaId}/sugerencias-material`,
      o.contratista,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual([
      { material: 'Herrajes', unidad: '' },
      { material: 'Correderas', unidad: '' },
    ]);
  });

  it('la Arquitecta ve los pendientes por obra, edita la cantidad (queda la original y se audita) y aprueba (CA-2.1, CA-2.2)', async () => {
    const { obra, pedidoIds } = await api.obraConPedidos();
    const p = await api.get('/materiales/pendientes');
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    const deLaObra = p.body.find(
      (o: { obraId: string }) => o.obraId === obra.id,
    );
    expect(deLaObra).toMatchObject({ obra: expect.any(String) });
    expect(deLaObra.pedidos.map((x: { id: string }) => x.id).sort()).toEqual(
      [...pedidoIds].sort(),
    );

    const v = await api.versionPedido(pedidoIds[0]);
    const e = await api.patch(`/materiales/pedidos/${pedidoIds[0]}`, {
      version: v,
      cantidad: '6',
    });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    expect(e.body).toMatchObject({
      cantidad: '6',
      cantidadOriginal: '4',
      estado: 'PEDIDO',
    });
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: {
          accion: 'MATERIALES_CANTIDAD_EDITADA',
          entidadId: pedidoIds[0],
        },
      }),
    ).toBe(1);
    esProblema(
      await api.patch(`/materiales/pedidos/${pedidoIds[0]}`, {
        version: v,
        cantidad: '7',
      }),
      409,
      'PEDIDO_MODIFICADO',
    );

    const a = await api.aprobar(pedidoIds[0]);
    expect(a).toMatchObject({
      estado: 'APROBADO',
      cantidad: '6',
      cantidadOriginal: '4',
    });
    const m = await api.get(`/obras/${obra.id}/materiales`);
    expect(m.status, JSON.stringify(m.body)).toBe(200);
    expect(m.body.listaCompras.map((x: { id: string }) => x.id)).toEqual([
      pedidoIds[0],
    ]);
    esProblema(
      await api.post(`/materiales/pedidos/${pedidoIds[0]}/aprobar`, {
        version: a.version,
      }),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('rechaza con motivo: el contratista lo ve y recibe un aviso; sin motivo → 400 (CA-2.2, H13)', async () => {
    const { tareaId, contratista, pedidoIds } = await api.obraConPedidos();
    const v = await api.versionPedido(pedidoIds[1]);
    esProblema(
      await api.post(`/materiales/pedidos/${pedidoIds[1]}/rechazar`, {
        version: v,
      }),
      400,
      'VALIDACION',
    );
    const r = await api.post(`/materiales/pedidos/${pedidoIds[1]}/rechazar`, {
      version: v,
      motivo: 'Hay en el depósito',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      estado: 'RECHAZADO',
      motivoRechazo: 'Hay en el depósito',
    });
    const mios = await api.get(
      `/mis-pedidos-material?tareaId=${tareaId}`,
      contratista,
    );
    expect(
      mios.body.find((x: { id: string }) => x.id === pedidoIds[1]),
    ).toMatchObject({
      estado: 'RECHAZADO',
      motivoRechazo: 'Hay en el depósito',
    });
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(
          contratista.email,
          'PEDIDO_MATERIAL_RECHAZADO',
        ).length > 0,
    );
  });

  it('solo la Arquitecta aprueba o rechaza (regla 3)', async () => {
    const { contratista, pedidoIds } = await api.obraConPedidos();
    const v = await api.versionPedido(pedidoIds[0]);
    const r = await api.post(
      `/materiales/pedidos/${pedidoIds[0]}/aprobar`,
      { version: v },
      contratista,
    );
    expect([403, 404]).toContain(r.status);
    const adm = await sesionComo(ctx, 'ADMINISTRACION');
    expect(
      (
        await api.post(
          `/materiales/pedidos/${pedidoIds[0]}/rechazar`,
          { version: v, motivo: 'x' },
          adm,
        )
      ).status,
    ).toBe(403);
  });
});
