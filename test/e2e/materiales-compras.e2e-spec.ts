// Spec 009, T007: registro de la compra (RF-3).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ErrorNegocio } from '../../src/common/errores/error-negocio.js';
import { EventosMaterialesSinConsumidor } from '../../src/modules/materiales/avisos/sin-consumidor.js';
import {
  APROBACION_COMPRA_CLIENTE,
  type AprobacionCompraClientePort,
} from '../../src/modules/materiales/puertos/puertos.js';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiMateriales } from './apoyo/materiales.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

describe('Compras de materiales (RF-3)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiMateriales>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiMateriales(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  const comprobante = (obraId: string, s: Sesion = arq) =>
    api.subirArchivo(
      'compra-comprobante',
      obraId,
      s,
      PDF,
      'ticket.pdf',
      'application/pdf',
    );

  it('registra la compra: crea la entrega en tránsito, los pedidos pasan a Comprado y avisa a quien recibe (CA-3.1, CA-3.2)', async () => {
    const o = await api.obraConCompra();
    const c = await api.get(`/obras/${o.obra.id}/materiales`);
    expect(c.body.compras).toEqual([
      expect.objectContaining({
        id: o.compraId,
        proveedor: 'Pinturería Centro',
        monto: '125000.50',
        moneda: 'ARS',
        paga: 'ESTUDIO',
        comprobante: null,
      }),
    ]);
    expect(c.body.entregas).toEqual([
      expect.objectContaining({
        id: o.entregaId,
        tipo: 'COMPRA',
        estado: 'EN_TRANSITO',
        fecha: '2027-01-04',
        desde: '09:00',
        hasta: '12:00',
        recibe: 'CONTRATISTA',
        receptorUsuarioId: o.contratista.usuarioId,
      }),
    ]);
    const ps = await ctx.prisma.pedidoMaterialTarea.findMany({
      where: { id: { in: o.pedidoIds } },
    });
    expect(ps.map((p) => p.estado)).toEqual(['COMPRADO', 'COMPRADO']);
    expect(ps.every((p) => p.compraId === o.compraId)).toBe(true);
    await esperarA(
      async () =>
        ctx.dobles.notificador.de(o.contratista.email, 'ENTREGA_PROGRAMADA')
          .length > 0,
    );
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: {
          accion: 'MATERIALES_COMPRA_REGISTRADA',
          entidadId: o.compraId,
        },
      }),
    ).toBe(1);
  });

  it('el mismo id no duplica la compra (Const. VI)', async () => {
    const o = await api.obraConPedidos();
    for (const id of o.pedidoIds) await api.aprobar(id);
    const cuerpo = {
      id: crypto.randomUUID(),
      pedidoIds: o.pedidoIds,
      proveedor: 'Corralón',
      monto: '1000.00',
      moneda: 'ARS',
      paga: 'ESTUDIO',
      entrega: api.entrega(o.contratista.usuarioId),
    };
    const a = await api.post(`/obras/${o.obra.id}/compras`, cuerpo);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const b = await api.post(`/obras/${o.obra.id}/compras`, cuerpo);
    expect(b.status).toBe(201);
    expect(b.body.id).toBe(a.body.id);
    expect(
      await ctx.prisma.compraMaterial.count({ where: { obraId: o.obra.id } }),
    ).toBe(1);
  });

  it('solo pedidos aprobados de la misma obra (CA-3.3)', async () => {
    const a = await api.obraConPedidos();
    esProblema(
      await api.registrarCompra(a.obra.id, {
        pedidoIds: a.pedidoIds,
        proveedor: 'X',
        monto: '10.00',
        moneda: 'ARS',
        paga: 'ESTUDIO',
        entrega: api.entrega(a.contratista.usuarioId),
      }),
      409,
      'TRANSICION_INVALIDA',
    );
    const b = await api.obraConPedidos();
    await api.aprobar(a.pedidoIds[0]);
    await api.aprobar(b.pedidoIds[0]);
    esProblema(
      await api.registrarCompra(a.obra.id, {
        pedidoIds: [a.pedidoIds[0], b.pedidoIds[0]],
        proveedor: 'X',
        monto: '10.00',
        moneda: 'ARS',
        paga: 'ESTUDIO',
        entrega: api.entrega(a.contratista.usuarioId),
      }),
      422,
      'PEDIDOS_DE_OTRA_OBRA',
    );
    esProblema(
      await api.registrarCompra(a.obra.id, {
        pedidoIds: [a.pedidoIds[0]],
        proveedor: 'X',
        monto: '0',
        moneda: 'ARS',
        paga: 'ESTUDIO',
        entrega: api.entrega(a.contratista.usuarioId),
      }),
      400,
      'VALIDACION',
    );
  });

  it('si paga el cliente: pide la aprobación de la 012 y deja la constancia para su cuenta (CA-3.4)', async () => {
    const puerto = ctx.app.get<AprobacionCompraClientePort>(
      APROBACION_COMPRA_CLIENTE,
      { strict: false },
    );
    const consumidor = ctx.app.get(EventosMaterialesSinConsumidor, {
      strict: false,
    });
    const exigir = vi.spyOn(puerto, 'exigirAprobacion');
    const recibir = vi.spyOn(consumidor, 'recibir');
    try {
      const o = await api.obraConCompra({
        paga: 'CLIENTE',
        moneda: 'USD',
        monto: '300.00',
      });
      expect(exigir).toHaveBeenCalledWith(o.obra.id, '300.00', 'USD');
      await esperarA(async () =>
        recibir.mock.calls.some(([e]) => e.compraId === o.compraId),
      );
      expect(
        recibir.mock.calls.find(([e]) => e.compraId === o.compraId)![0],
      ).toEqual({
        compraId: o.compraId,
        obraId: o.obra.id,
        monto: '300.00',
        moneda: 'USD',
        comprobanteId: null,
      });

      // Sin la aprobación previa (012), la compra no se registra.
      exigir.mockRejectedValueOnce(
        new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'Falta la aprobación del cliente',
        ),
      );
      const otra = await api.obraConPedidos();
      for (const id of otra.pedidoIds) await api.aprobar(id);
      esProblema(
        await api.registrarCompra(otra.obra.id, {
          pedidoIds: otra.pedidoIds,
          proveedor: 'X',
          monto: '999999.00',
          moneda: 'ARS',
          paga: 'CLIENTE',
          entrega: api.entrega(otra.contratista.usuarioId),
        }),
        409,
        'TRANSICION_INVALIDA',
      );
      expect(
        await ctx.prisma.compraMaterial.count({
          where: { obraId: otra.obra.id },
        }),
      ).toBe(0);
    } finally {
      exigir.mockRestore();
      recibir.mockRestore();
    }
  });

  it('comprobante por tus (PDF), al registrar o después; uno de otra obra no vale (CA-3.6, H7)', async () => {
    const o = await api.obraConPedidos();
    for (const id of o.pedidoIds) await api.aprobar(id);
    const otra = await api.obraConPedidos();
    const ajeno = await comprobante(otra.obra.id);
    const base = {
      pedidoIds: o.pedidoIds,
      proveedor: 'Corralón',
      monto: '5000.00',
      moneda: 'ARS',
      paga: 'ESTUDIO',
      entrega: api.entrega(o.contratista.usuarioId),
    };
    esProblema(
      await api.registrarCompra(o.obra.id, { ...base, comprobanteId: ajeno }),
      422,
      'COMPROBANTE_INVALIDO',
    );
    const r = await api.registrarCompra(o.obra.id, base);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const propio = await comprobante(o.obra.id);
    const v = (
      await ctx.prisma.compraMaterial.findUniqueOrThrow({
        where: { id: r.body.id },
      })
    ).version;
    const c = await api.put(`/materiales/compras/${r.body.id}/comprobante`, {
      version: v,
      comprobanteId: propio,
    });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    expect(c.body.comprobante).toMatchObject({
      archivoId: propio,
      mime: 'application/pdf',
    });
    for (const s of [arq, adm]) {
      const d = await ctx
        .http()
        .get(`/api/v1/materiales/compras/${r.body.id}/comprobante`)
        .set(s.auth);
      expect(d.status).toBe(200);
      expect(d.headers['content-type']).toContain('application/pdf');
    }
    esProblema(
      await ctx
        .http()
        .get(`/api/v1/materiales/compras/${r.body.id}/comprobante`)
        .set(o.contratista.auth),
      403,
      'SIN_PERMISO',
    );
  }, 30_000);

  it('Administración ve las compras por obra y moneda, en lectura (CA-3.5)', async () => {
    const o = await api.obraConCompra({ moneda: 'USD', monto: '80.00' });
    const r = await api.get(`/compras?obraId=${o.obra.id}`, adm);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual([
      expect.objectContaining({
        id: o.compraId,
        obraId: o.obra.id,
        obra: expect.any(String),
        proveedor: 'Pinturería Centro',
        monto: '80.00',
        moneda: 'USD',
        paga: 'ESTUDIO',
      }),
    ]);
    expect(
      (await api.get(`/compras?obraId=${o.obra.id}&moneda=ARS`, adm)).body,
    ).toEqual([]);
    const m = await api.get(`/obras/${o.obra.id}/materiales`, adm);
    expect(m.body.pedidos).toEqual([]);
    expect(m.body.compras).toHaveLength(1);
    const otra = await api.obraConPedidos();
    expect(
      (
        await api.registrarCompra(
          otra.obra.id,
          {
            pedidoIds: otra.pedidoIds,
            proveedor: 'X',
            monto: '1.00',
            moneda: 'ARS',
            paga: 'ESTUDIO',
            entrega: api.entrega(otra.contratista.usuarioId),
          },
          adm,
        )
      ).status,
    ).toBe(403);
  });
});
