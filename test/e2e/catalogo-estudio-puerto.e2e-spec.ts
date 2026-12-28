// Spec 013, T009: el puerto VENTAS_CATALOGO (plan §6.6) y el cobro de la
// venta sin pasar por las selecciones (que llegan con T010): ofrecer,
// crearVenta y anular dentro de una transacción, resumen; pagar, validar con
// REC, rechazar, pago manual, comprobante, recibo PDF y avisos por el outbox.
import { Outbox } from '@nestjs/outbox';
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import {
  apiTerminaciones,
  claves,
  RECIBO,
  type RespuestaPago,
  textoPdf,
} from './apoyo/terminaciones.js';
import { PrismaService } from '../../src/infraestructura/prisma.service.js';
import {
  VENTAS_CATALOGO,
  type VentasCatalogoPort,
} from '../../src/modules/catalogo-estudio/puertos/ventas-catalogo.js';

describe('Catálogo del estudio: puerto VENTAS_CATALOGO y cobro (T009)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiTerminaciones>;
  let puerto: VentasCatalogoPort;
  let prisma: PrismaService;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiTerminaciones(ctx, arq, adm);
    puerto = ctx.app.get<VentasCatalogoPort>(VENTAS_CATALOGO);
    prisma = ctx.app.get(PrismaService);
  });
  afterAll(() => ctx?.cerrar());

  /** Como terminaciones al elegir: la venta en una transacción y notify después. */
  async function venta(
    o: Awaited<ReturnType<typeof api.obraConCliente>>,
    d: { precio?: string; costo?: string; cantidad?: string } = {},
  ) {
    const p = await api.producto({
      precioVenta: d.precio ?? '1000.00',
      costo: d.costo ?? '400.00',
    });
    const ofrecido = await prisma.$transaction((tx) =>
      puerto.ofrecer(tx, p.id),
    );
    const id = await prisma.$transaction((tx) =>
      puerto.crearVenta(tx, {
        obraId: o.obra.id,
        clienteId: o.ficha.id,
        productoId: p.id,
        descripcion: ofrecido.nombre,
        cantidad: d.cantidad ?? '3',
        precioUnitario: ofrecido.precioVenta,
        usuarioId: o.usuario.id,
        contexto: { ip: '127.0.0.1', userAgent: 'vitest' },
      }),
    );
    ctx.app.get(Outbox).notify();
    return { id, producto: p };
  }

  it('ofrecer: ACTIVO copia nombre, medidas y precio; INACTIVO 422; crearVenta guarda el costo del momento, audita y avisa al titular', async () => {
    const o = await api.obraConCliente();
    const p = await api.producto({ precioVenta: '150000.00', medidas: 'X' });
    expect(await prisma.$transaction((tx) => puerto.ofrecer(tx, p.id))).toEqual(
      { nombre: p.nombre, medidas: 'X', precioVenta: '150000.00' },
    );
    await api.editarProducto(p.id, { estado: 'INACTIVO' });
    await expect(
      prisma.$transaction((tx) => puerto.ofrecer(tx, p.id)),
    ).rejects.toMatchObject({ codigo: 'PRODUCTO_INACTIVO' });

    const v = await venta(o, { precio: '0.10', costo: '0.05', cantidad: '3' });
    const fila = await ctx.prisma.venta.findUniqueOrThrow({
      where: { id: v.id },
      include: { lineas: true },
    });
    expect({
      total: fila.total.toFixed(2),
      costo: fila.costo.toFixed(2),
      estado: fila.estado,
      creadaPor: fila.creadaPor,
      costoUnitario: fila.lineas[0].costoUnitario.toFixed(2),
    }).toEqual({
      total: '0.30',
      costo: '0.15',
      estado: 'POR_COBRAR',
      creadaPor: o.usuario.id,
      costoUnitario: '0.05',
    });
    const aviso = await api.esperarEmail(
      o.usuario.email,
      'VENTA_PARA_PAGAR',
      'ventaId',
      v.id,
    );
    expect(aviso.datos).toMatchObject({
      total: '0.30',
      descripcion: v.producto.nombre,
    });
    expect((await api.auditoria(v.id))[0]).toMatchObject({
      accion: 'CATALOGO_VENTA_CREADA',
      entidad: 'venta',
      obraId: o.obra.id,
      ip: '127.0.0.1',
    });

    const deCli = await api.venta(v.id, o.cliente);
    expect(deCli.body).toEqual({
      id: v.id,
      descripcion: v.producto.nombre,
      cantidad: '3.00',
      total: '0.30',
      estado: 'POR_COBRAR',
      pagos: [],
    });
    const deArq = await api.venta(v.id, arq);
    expect(deArq.body).toMatchObject({
      total: '0.30',
      costo: '0.15',
      margen: '0.15',
      pagos: [],
    });
    const dis = await sesionComo(ctx, 'DISENADOR');
    expect((await api.venta(v.id, dis)).status).toBe(403);
    const otro = await api.obraConCliente();
    expect((await api.venta(v.id, otro.cliente)).status).toBe(404);
  });

  it('pagar → validar: REC, venta COBRADA, PDF "Venta del estudio", emails y resumen; un solo pago vivo; anular con pago 409 VENTA_CON_COBRO', async () => {
    const o = await api.obraConCliente();
    const v = await venta(o);
    const r = await api.pagarVenta(v.id, o.obra.id, o.cliente);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const pago = (r.body as RespuestaPago).pago;
    expect(r.body).toMatchObject({
      pago: { estado: 'SUBIDO', monto: '3000.00', medio: 'TRANSFERENCIA' },
      venta: { id: v.id, estado: 'POR_COBRAR' },
    });
    for (const c of ['subidoPor', 'productoId', 'costo'])
      expect(claves(r.body).has(c), c).toBe(false);
    await api.esperarEmail(
      adm.email,
      'COMPROBANTE_VENTA_SUBIDO',
      'pagoId',
      pago.id,
    );
    esProblema(
      await api.pagarVenta(v.id, o.obra.id, o.cliente),
      409,
      'PAGO_VENTA_EN_CURSO',
    );
    await expect(
      prisma.$transaction((tx) =>
        puerto.anular(tx, v.id, 'Otro color', arq.usuarioId),
      ),
    ).rejects.toMatchObject({ codigo: 'VENTA_CON_COBRO' });

    const panel = await api.get('/catalogo-estudio/pagos?estado=SUBIDO', adm);
    expect(
      (panel.body as { pago: { id: string } }[]).find(
        (x) => x.pago.id === pago.id,
      ),
    ).toMatchObject({
      venta: { id: v.id, total: '3000.00', descripcion: v.producto.nombre },
      obra: { id: o.obra.id },
    });
    expect(
      (
        await api.descargar(
          `/catalogo-estudio/pagos/${pago.id}/comprobante`,
          o.cliente,
        )
      ).status,
    ).toBe(200);

    const val = await api.validarPago(pago.id);
    expect(val.status, JSON.stringify(val.body)).toBe(200);
    const numero = (val.body as RespuestaPago).pago.recibo!.numero;
    expect(numero).toMatch(RECIBO);
    expect((val.body as RespuestaPago).venta.estado).toBe('COBRADA');
    const aviso = await api.esperarEmail(
      o.usuario.email,
      'PAGO_VENTA_VALIDADO',
      'pagoId',
      pago.id,
    );
    expect(aviso.datos).toMatchObject({ recibo: numero });
    esProblema(await api.validarPago(pago.id), 409, 'COMPROBANTE_YA_REVISADO');
    esProblema(
      await api.validarPago(pago.id, { version: 0 }),
      409,
      'PAGO_VENTA_MODIFICADO',
    );

    const pdf = await esperarA(
      async () => {
        const res = await api.descargar(
          `/catalogo-estudio/pagos/${pago.id}/recibo`,
          o.cliente,
        );
        return res.status === 200 ? res : null;
      },
      { timeoutMs: 30_000 },
    );
    const texto = await textoPdf(pdf.body as Buffer);
    expect(texto).toContain('Venta del estudio');
    expect(texto).toContain(numero);
    await esperarA(
      async () =>
        (await ctx.prisma.pagoVenta.findUniqueOrThrow({
          where: { id: pago.id },
        }))!.reciboPdfKey,
      { timeoutMs: 30_000 },
    );

    const resumen = await puerto.resumen([v.id]);
    expect(resumen.get(v.id)).toMatchObject({
      estado: 'COBRADA',
      total: '3000.00',
      pagoVivo: 'VALIDADO',
      recibo: numero,
      pago: { id: pago.id, estado: 'VALIDADO', recibo: { numero } },
    });

    const l = await api.ventas(`?obraId=${o.obra.id}&estado=COBRADA`, adm);
    expect(l.body).toMatchObject({
      ventas: [{ id: v.id, recibo: numero, margen: '1800.00' }],
      resumen: { total: '3000.00', costo: '1200.00', margen: '1800.00' },
    });
    for (const s of [o.cliente])
      esProblema(await api.ventas('', s), 403, 'SIN_PERMISO');
  }, 60_000);

  it('rechazar con motivo deja volver a subir; pago manual nace VALIDADO; anular sin pago: ANULADA con motivo, auditada, y no se paga', async () => {
    const o = await api.obraConCliente();
    const v = await venta(o);
    const p = await api.pagoVenta(v.id, o.obra.id, o.cliente);
    esProblema(await api.rechazarPago(p.id, undefined), 400, 'VALIDACION');
    const r = await api.rechazarPago(p.id, 'No se lee');
    expect(r.body).toMatchObject({
      pago: { estado: 'RECHAZADO', motivo: 'No se lee' },
      venta: { estado: 'POR_COBRAR' },
    });
    await api.esperarEmail(
      o.usuario.email,
      'COMPROBANTE_VENTA_RECHAZADO',
      'pagoId',
      p.id,
    );

    const id = randomUUID();
    const adjuntoId = await api.subirComprobanteVenta(o.obra.id, adm);
    const m = await api.pagoManualVenta(v.id, o.obra.id, { id, adjuntoId });
    expect(m.status, JSON.stringify(m.body)).toBe(201);
    expect(m.body).toMatchObject({
      pago: { id, estado: 'VALIDADO', medio: 'EFECTIVO' },
      venta: { estado: 'COBRADA' },
    });
    expect(
      (await api.pagoManualVenta(v.id, o.obra.id, { id, adjuntoId })).status,
    ).toBe(200);

    const w = await venta(o);
    await prisma.$transaction((tx) =>
      puerto.anular(tx, w.id, 'Otro color', arq.usuarioId, {
        ip: '127.0.0.1',
        userAgent: null,
      }),
    );
    expect(
      await ctx.prisma.venta.findUniqueOrThrow({ where: { id: w.id } }),
    ).toMatchObject({
      estado: 'ANULADA',
      motivoAnulacion: 'Otro color',
      anuladaPor: arq.usuarioId,
    });
    expect((await api.auditoria(w.id)).map((x) => x.accion)).toContain(
      'CATALOGO_VENTA_ANULADA',
    );
    esProblema(
      await api.pagarVenta(w.id, o.obra.id, o.cliente),
      409,
      'TRANSICION_INVALIDA',
    );
  }, 60_000);
});
