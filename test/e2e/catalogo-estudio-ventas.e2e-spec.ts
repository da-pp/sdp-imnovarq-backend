// Spec 013, T004: ventas del catálogo del estudio y su cobro (RF-4, reglas 1,
// 2 y 4). Elegir un producto ofrecido crea la venta POR_COBRAR (precio
// congelado al ofrecer, costo al elegir); el cliente paga con comprobante y
// Administración valida con recibo REC de la serie compartida o rechaza con
// motivo; pago manual en efectivo; un solo pago vivo; reabrir anula la venta
// sin pagos; la lista de ventas cobradas trae resumen exacto; la 004 y la 012
// no cambian.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { archivoDePrueba } from './apoyo/legajos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import {
  apiTerminaciones,
  claves,
  nroRecibo,
  type PagoVenta,
  RECIBO,
  type RespuestaPago,
  type Seleccion,
  textoPdf,
} from './apoyo/terminaciones.js';

/** Claves que el cliente nunca recibe (regla 1, plan §6.7). */
const PROHIBIDAS_CLIENTE = [
  'costo',
  'costoUnitario',
  'margen',
  'proveedor',
  'productoId',
  'producto',
];

type VentaEstudio = {
  id: string;
  obra: { id: string; nombre: string };
  cliente: { nombre: string };
  lineas: {
    descripcion: string;
    cantidad: string;
    precioUnitario: string;
    costoUnitario: string;
  }[];
  total: string;
  costo: string;
  margen: string;
  estado: string;
  creadaEn: string;
  cobradaEn: string | null;
  recibo?: string | null;
};

describe('Catálogo del estudio: ventas y cobro (RF-4)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiTerminaciones>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiTerminaciones(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  it('elegir un producto ofrecido crea la venta POR_COBRAR: total = cantidad × precio congelado, costo al elegir, email al titular; el cliente no ve costo ni margen (CA-4.2, CA-4.3, N-064)', async () => {
    const o = await api.obraConCliente();
    const p = await api.producto({
      precioVenta: '150000.00',
      costo: '90000.00',
    });
    const delCatalogo = api.opcionCatalogo(p.id, '2');
    const sel = await api.seleccion(o.obra.id, {
      opciones: [api.opcionLibre(), delCatalogo],
    });
    // La opción copia nombre, medidas y precio del producto al ofrecerla.
    const ofrecida = sel.opciones.find((x) => x.id === delCatalogo.id)!;
    expect(ofrecida).toMatchObject({
      titulo: p.nombre,
      medidas: p.medidas,
      delCatalogo: true,
      cantidad: '2.00',
      precioVenta: '150000.00',
      total: '300000.00',
    });

    // Cambiar precio y costo después de ofrecer: la oferta no cambia, el costo
    // de la venta es el del momento de elegir.
    await api.editarProducto(p.id, {
      precioVenta: '200000.00',
      costo: '95000.00',
    });
    const r = await api.elegir(sel.id, delCatalogo.id!, o.cliente);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const elegida = r.body as Seleccion;
    expect(elegida).toMatchObject({
      estado: 'ELEGIDA',
      opcionElegidaId: delCatalogo.id,
      estadoCompra: 'POR_COMPRAR',
      via: 'CATALOGO',
      venta: { total: '300000.00', estado: 'POR_COBRAR' },
    });
    const k = claves(r.body);
    for (const c of PROHIBIDAS_CLIENTE) expect(k.has(c), c).toBe(false);

    const ventaId = (await api.ventaDe(sel.id))!;
    expect(elegida.venta!.id).toBe(ventaId);
    const fila = await ctx.prisma.venta.findUniqueOrThrow({
      where: { id: ventaId },
      include: { lineas: true },
    });
    expect({
      obraId: fila.obraId,
      clienteId: fila.clienteId,
      total: fila.total.toFixed(2),
      costo: fila.costo.toFixed(2),
      estado: fila.estado,
      creadaPor: fila.creadaPor,
      lineas: fila.lineas.map((l) => ({
        productoId: l.productoId,
        descripcion: l.descripcion,
        cantidad: l.cantidad.toFixed(2),
        precioUnitario: l.precioUnitario.toFixed(2),
        costoUnitario: l.costoUnitario.toFixed(2),
      })),
    }).toEqual({
      obraId: o.obra.id,
      clienteId: o.ficha.id,
      total: '300000.00',
      costo: '190000.00',
      estado: 'POR_COBRAR',
      creadaPor: o.usuario.id,
      lineas: [
        {
          productoId: p.id,
          descripcion: p.nombre,
          cantidad: '2.00',
          precioUnitario: '150000.00',
          costoUnitario: '95000.00',
        },
      ],
    });
    const aviso = await api.esperarEmail(
      o.usuario.email,
      'VENTA_PARA_PAGAR',
      'ventaId',
      ventaId,
    );
    expect(aviso.datos).toMatchObject({
      total: '300000.00',
      descripcion: p.nombre,
    });
    expect((await api.auditoria(ventaId))[0]).toMatchObject({
      accion: 'CATALOGO_VENTA_CREADA',
      entidad: 'venta',
      obraId: o.obra.id,
    });

    // Editar el costo otra vez no cambia la venta creada.
    await api.editarProducto(p.id, { costo: '10.00' });

    // Detalle: la Arquitecta con costo y margen; el cliente, sin ellos.
    const deArq = await api.venta(ventaId, arq);
    expect(deArq.status, JSON.stringify(deArq.body)).toBe(200);
    expect(deArq.body).toMatchObject({
      id: ventaId,
      total: '300000.00',
      costo: '190000.00',
      margen: '110000.00',
      estado: 'POR_COBRAR',
      lineas: [
        {
          descripcion: p.nombre,
          cantidad: '2.00',
          precioUnitario: '150000.00',
          costoUnitario: '95000.00',
        },
      ],
    });
    const deCli = await api.venta(ventaId, o.cliente);
    expect(deCli.status, JSON.stringify(deCli.body)).toBe(200);
    expect(deCli.body).toEqual({
      id: ventaId,
      descripcion: p.nombre,
      cantidad: '2.00',
      total: '300000.00',
      estado: 'POR_COBRAR',
      pagos: [],
    });
  });

  it('comprobante del cliente → Administración valida: REC correlativo con la 004, venta COBRADA, PDF "Venta del estudio", emails y auditoría; un solo pago vivo (CA-4.2, H7)', async () => {
    const o = await api.obraConCliente();
    const { ventaId } = await api.ventaElegida(o, {
      producto: { precioVenta: '1000.00', costo: '400.00' },
      cantidad: '3',
    });

    const comprobanteId = await api.subirComprobanteVenta(o.obra.id, o.cliente);
    const id = randomUUID();
    const r = await api.pagarVenta(ventaId, o.obra.id, o.cliente, {
      id,
      comprobanteId,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body as RespuestaPago).toMatchObject({
      pago: {
        id,
        estado: 'SUBIDO',
        monto: '3000.00',
        fecha: api.hoy(),
        fechaAcreditacion: null,
        medio: 'TRANSFERENCIA',
        motivo: null,
        recibo: null,
        version: 0,
      },
      venta: { id: ventaId, estado: 'POR_COBRAR' },
    });
    await api.esperarEmail(adm.email, 'COMPROBANTE_VENTA_SUBIDO', 'pagoId', id);
    expect((await api.auditoria(id))[0]).toMatchObject({
      accion: 'CATALOGO_COMPROBANTE_SUBIDO',
      entidad: 'pago-venta',
      usuarioId: o.usuario.id,
      obraId: o.obra.id,
    });

    // Un solo pago vivo.
    esProblema(
      await api.pagarVenta(ventaId, o.obra.id, o.cliente),
      409,
      'PAGO_VENTA_EN_CURSO',
    );

    // Panel de Administración.
    const panel = await api.get('/catalogo-estudio/pagos?estado=SUBIDO', adm);
    expect(panel.status, JSON.stringify(panel.body)).toBe(200);
    expect(
      (panel.body as { pago: { id: string } }[]).find((x) => x.pago.id === id),
    ).toMatchObject({
      pago: { id, estado: 'SUBIDO', monto: '3000.00' },
      venta: { id: ventaId, total: '3000.00', descripcion: expect.any(String) },
      obra: { id: o.obra.id, nombre: o.obra.nombre },
      cliente: { nombre: expect.any(String) },
    });

    // El comprobante lo bajan el cliente, la Arquitecta y Administración.
    for (const s of [o.cliente, arq, adm])
      expect(
        (await api.descargar(`/catalogo-estudio/pagos/${id}/comprobante`, s))
          .status,
      ).toBe(200);

    // Valida: recibo REC y venta COBRADA.
    const v = await api.validarPago(id);
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    const pago = (v.body as RespuestaPago).pago;
    expect(v.body).toMatchObject({
      pago: {
        estado: 'VALIDADO',
        fechaAcreditacion: api.hoy(),
        recibo: { numero: expect.stringMatching(RECIBO) },
      },
      venta: { id: ventaId, estado: 'COBRADA' },
    });
    expect(
      (await ctx.prisma.venta.findUniqueOrThrow({ where: { id: ventaId } }))
        .cobradaEn,
    ).not.toBeNull();
    const aviso = await api.esperarEmail(
      o.usuario.email,
      'PAGO_VENTA_VALIDADO',
      'pagoId',
      id,
    );
    expect(aviso.datos).toMatchObject({ recibo: pago.recibo!.numero });
    expect((await api.auditoria(id)).map((x) => x.accion)).toContain(
      'CATALOGO_PAGO_VALIDADO',
    );

    // Misma serie que la 004: después del recibo de la seña.
    const sena = await ctx.prisma.recibo.findFirstOrThrow({
      where: { pago: { cuota: { presupuestoId: o.presupuesto.id } } },
    });
    expect(pago.recibo!.numero.slice(0, 9)).toBe(sena.numero.slice(0, 9));
    expect(nroRecibo(pago.recibo!.numero)).toBeGreaterThan(
      nroRecibo(sena.numero),
    );

    // PDF del recibo.
    const pdf = await esperarA(
      async () => {
        const res = await api.descargar(
          `/catalogo-estudio/pagos/${id}/recibo`,
          o.cliente,
        );
        return res.status === 200 ? res : null;
      },
      { timeoutMs: 30_000 },
    );
    expect(pdf.headers['content-type']).toContain('application/pdf');
    const texto = await textoPdf(pdf.body as Buffer);
    expect(texto).toContain('Venta del estudio');
    expect(texto).toContain(pago.recibo!.numero);

    // La vista del cliente lo muestra.
    const det = await api.venta(ventaId, o.cliente);
    expect(det.body).toMatchObject({
      estado: 'COBRADA',
      pagos: [
        { id, estado: 'VALIDADO', recibo: { numero: pago.recibo!.numero } },
      ],
    });

    // Validar de nuevo: 409; con versión vieja, 409; ya cobrada no se paga.
    esProblema(await api.validarPago(id), 409, 'COMPROBANTE_YA_REVISADO');
    esProblema(
      await api.validarPago(id, { version: 0 }),
      409,
      'PAGO_VENTA_MODIFICADO',
    );
    expect((await api.pagarVenta(ventaId, o.obra.id, o.cliente)).status).toBe(
      409,
    );
  }, 60_000);

  it('rechazo con motivo: la venta sigue POR_COBRAR, email a quien lo subió y al titular, y se puede volver a subir; sin motivo 400 (CA-4.2)', async () => {
    const o = await api.obraConCliente();
    const completo = await api.contacto(o.ficha.id, 'COMPLETO');
    const { ventaId } = await api.ventaElegida(o);
    const p = await api.pagoVenta(ventaId, o.obra.id, completo.sesion);
    esProblema(await api.rechazarPago(p.id, undefined), 400, 'VALIDACION');
    const r = await api.rechazarPago(p.id, 'No se lee el comprobante');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      pago: {
        estado: 'RECHAZADO',
        motivo: 'No se lee el comprobante',
        recibo: null,
      },
      venta: { id: ventaId, estado: 'POR_COBRAR' },
    });
    for (const email of [completo.usuario.email, o.usuario.email])
      await api.esperarEmail(
        email,
        'COMPROBANTE_VENTA_RECHAZADO',
        'pagoId',
        p.id,
      );
    expect((await api.auditoria(p.id)).map((x) => x.accion)).toContain(
      'CATALOGO_COMPROBANTE_RECHAZADO',
    );
    esProblema(await api.validarPago(p.id), 409, 'COMPROBANTE_YA_REVISADO');

    // Se puede volver a subir y validar.
    const otro = await api.pagoVenta(ventaId, o.obra.id, o.cliente);
    expect((await api.validarPago(otro.id)).status).toBe(200);
  });

  it('pago manual de Administración en efectivo: nace VALIDADO con REC y cobra la venta; idempotente; el cliente y la Arquitecta no lo registran (H7)', async () => {
    const o = await api.obraConCliente();
    const { ventaId } = await api.ventaElegida(o, {
      producto: { precioVenta: '500.00', costo: '100.00' },
      cantidad: '1',
    });
    const adjuntoId = await api.subirComprobanteVenta(o.obra.id, adm);
    const id = randomUUID();
    const r = await api.pagoManualVenta(ventaId, o.obra.id, { id, adjuntoId });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({
      pago: {
        id,
        estado: 'VALIDADO',
        monto: '500.00',
        medio: 'EFECTIVO',
        recibo: { numero: expect.stringMatching(RECIBO) },
      },
      venta: { id: ventaId, estado: 'COBRADA' },
    });
    expect((await api.auditoria(id))[0]).toMatchObject({
      accion: 'CATALOGO_PAGO_MANUAL',
      usuarioId: adm.usuarioId,
      obraId: o.obra.id,
    });
    const otra = await api.pagoManualVenta(ventaId, o.obra.id, {
      id,
      adjuntoId,
    });
    expect(otra.status).toBe(200);
    expect(await ctx.prisma.pagoVenta.count({ where: { ventaId } })).toBe(1);

    const o2 = await api.obraConCliente();
    const v2 = await api.ventaElegida(o2);
    for (const s of [o2.cliente, arq])
      expect(
        (
          await api.post(
            `/catalogo-estudio/ventas/${v2.ventaId}/pagos-manuales`,
            {
              id: randomUUID(),
              medio: 'EFECTIVO',
              fechaAcreditacion: api.hoy(),
              adjuntoId: randomUUID(),
            },
            s,
          )
        ).status,
      ).toBe(403);
  });

  it('reabrir la selección anula la venta sin pagos (CATALOGO_VENTA_ANULADA); con un pago subido o validado, 409 VENTA_CON_COBRO (H5)', async () => {
    const o = await api.obraConCliente();
    const a = await api.ventaElegida(o);
    const r = await api.reabrir(a.seleccion.id, 'El cliente quiere otro color');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      estado: 'ABIERTA',
      opcionElegidaId: null,
      estadoCompra: null,
      venta: null,
    });
    const anulada = await ctx.prisma.venta.findUniqueOrThrow({
      where: { id: a.ventaId },
    });
    expect(anulada).toMatchObject({
      estado: 'ANULADA',
      motivoAnulacion: 'El cliente quiere otro color',
      anuladaPor: arq.usuarioId,
    });
    expect((await api.auditoria(a.ventaId)).map((x) => x.accion)).toContain(
      'CATALOGO_VENTA_ANULADA',
    );
    // Anulada: no se paga.
    expect((await api.pagarVenta(a.ventaId, o.obra.id, o.cliente)).status).toBe(
      409,
    );

    // Elegir de nuevo crea otra venta.
    const otra = await api.elegir(a.seleccion.id, a.opcionId, o.cliente);
    expect(otra.status, JSON.stringify(otra.body)).toBe(200);
    const nueva = (await api.ventaDe(a.seleccion.id))!;
    expect(nueva).not.toBe(a.ventaId);

    // Con un pago subido: 409, y nada cambia.
    await api.pagoVenta(nueva, o.obra.id, o.cliente);
    esProblema(
      await api.reabrir(a.seleccion.id, 'Otra vez'),
      409,
      'VENTA_CON_COBRO',
    );
    expect(
      (await ctx.prisma.venta.findUniqueOrThrow({ where: { id: nueva } }))
        .estado,
    ).toBe('POR_COBRAR');
    expect(
      (
        await ctx.prisma.seleccion.findUniqueOrThrow({
          where: { id: a.seleccion.id },
        })
      ).estado,
    ).toBe('ELEGIDA');

    // Con el pago validado (venta COBRADA): también 409 VENTA_CON_COBRO (T019).
    const pago = await ctx.prisma.pagoVenta.findFirstOrThrow({
      where: { ventaId: nueva },
    });
    expect((await api.validarPago(pago.id)).status).toBe(200);
    esProblema(
      await api.reabrir(a.seleccion.id, 'Ya pagó'),
      409,
      'VENTA_CON_COBRO',
    );
    expect(
      (await ctx.prisma.venta.findUniqueOrThrow({ where: { id: nueva } }))
        .estado,
    ).toBe('COBRADA');
  });

  it('lista de ventas cobradas para el contador: líneas, costo, margen y resumen exactos; Administración la ve, el cliente 403 (CA-4.3)', async () => {
    const o = await api.obraConCliente();
    const v1 = await api.ventaElegida(o, {
      producto: { precioVenta: '0.10', costo: '0.05' },
      cantidad: '1',
    });
    const v2 = await api.ventaElegida(o, {
      producto: { precioVenta: '0.20', costo: '0.07' },
      cantidad: '1',
    });
    const v3 = await api.ventaElegida(o, {
      producto: { precioVenta: '999.99', costo: '1.00' },
      cantidad: '1',
    });
    await api.cobrar(v1.ventaId, o.obra.id, o.cliente);
    await api.cobrar(v2.ventaId, o.obra.id, o.cliente);
    // v3 queda POR_COBRAR: no entra en el resumen de cobradas.

    for (const s of [arq, adm]) {
      const r = await api.ventas(`?obraId=${o.obra.id}&estado=COBRADA`, s);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const { ventas, resumen } = r.body as {
        ventas: VentaEstudio[];
        resumen: { total: string; costo: string; margen: string };
      };
      expect(ventas.map((x) => x.id).sort()).toEqual(
        [v1.ventaId, v2.ventaId].sort(),
      );
      expect(ventas.find((x) => x.id === v1.ventaId)).toMatchObject({
        obra: { id: o.obra.id, nombre: o.obra.nombre },
        cliente: { nombre: expect.any(String) },
        lineas: [
          {
            descripcion: v1.producto.nombre,
            cantidad: '1.00',
            precioUnitario: '0.10',
            costoUnitario: '0.05',
          },
        ],
        total: '0.10',
        costo: '0.05',
        margen: '0.05',
        estado: 'COBRADA',
        cobradaEn: expect.any(String),
        recibo: expect.stringMatching(RECIBO),
      });
      expect(resumen).toEqual({ total: '0.30', costo: '0.12', margen: '0.18' });
    }
    expect(v3.ventaId).toBeTruthy();

    const completo = await api.contacto(o.ficha.id, 'COMPLETO');
    for (const s of [o.cliente, completo.sesion])
      esProblema(
        await api.ventas(`?obraId=${o.obra.id}`, s),
        403,
        'SIN_PERMISO',
      );
  }, 60_000);

  it('la 004 y la 012 no cambian: cuotas, comprobantes, pagos, recibos de cuotas, % pagado, estado de cuenta y cuentas del cliente (regla 4, CA-4.2)', async () => {
    const o = await api.obraConCliente();
    const presupuestoId = o.presupuesto.id;
    const foto = async () => ({
      cuotas: await ctx.prisma.cuota.findMany({
        where: { presupuestoId },
        orderBy: { numero: 'asc' },
        select: { id: true, estado: true, monto: true, version: true },
      }),
      comprobantes: await ctx.prisma.comprobante.count({
        where: { cuota: { presupuestoId } },
      }),
      pagos: await ctx.prisma.pago.count({
        where: { cuota: { presupuestoId } },
      }),
      recibos: await ctx.prisma.recibo.count({
        where: { pago: { cuota: { presupuestoId } } },
      }),
      carpeta: (await api.get(`/obras/${o.obra.id}`, arq)).body.resumen.pagos,
      cuenta: (await api.get('/estado-de-cuenta', o.cliente)).body.saldos,
      presupuesto: (await api.get(`/presupuestos/${presupuestoId}`, arq)).body,
      cuentasCliente: await ctx.prisma.cuentaCliente.count({
        where: { obraId: o.obra.id },
      }),
    });
    const antes = await foto();
    const a = await api.ventaElegida(o);
    await api.cobrar(a.ventaId, o.obra.id, o.cliente);
    const b = await api.ventaElegida(o);
    await api.pagoManualVenta(b.ventaId, o.obra.id);
    expect(await foto()).toEqual(antes);
  }, 60_000);

  it('pagar: idempotente, fecha futura 400, comprobante ajeno 422; titular y Completo pagan, Solo lectura, Arquitecta y Administración 403; obra cancelada no se paga pero se valida (H11)', async () => {
    const o = await api.obraConCliente();
    const { ventaId } = await api.ventaElegida(o);
    const lectura = await api.contacto(o.ficha.id, 'SOLO_LECTURA');
    const completo = await api.contacto(o.ficha.id, 'COMPLETO');

    esProblema(
      await api.pagarVenta(ventaId, o.obra.id, o.cliente, {
        fecha: api.hoy(1),
      }),
      400,
      'VALIDACION',
    );
    const ajeno = await archivoDePrueba(ctx, {
      entidad: 'catalogo-venta-comprobante',
      entidadId: o.obra.id,
      subidoPorId: adm.usuarioId,
    });
    for (const comprobanteId of [ajeno.id, randomUUID()])
      esProblema(
        await api.pagarVenta(ventaId, o.obra.id, o.cliente, { comprobanteId }),
        422,
        'COMPROBANTE_INVALIDO',
      );

    const comprobanteId = await api.subirComprobanteVenta(o.obra.id, o.cliente);
    for (const s of [lectura.sesion, arq, adm])
      expect(
        (await api.pagarVenta(ventaId, o.obra.id, s, { comprobanteId })).status,
      ).toBe(403);
    await expect(
      api.subirComprobanteVenta(o.obra.id, lectura.sesion),
    ).rejects.toThrow(/403/);

    const cuerpo = {
      id: randomUUID(),
      comprobanteId: await api.subirComprobanteVenta(
        o.obra.id,
        completo.sesion,
      ),
    };
    const r = await api.pagarVenta(ventaId, o.obra.id, completo.sesion, cuerpo);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const repetido = await api.pagarVenta(
      ventaId,
      o.obra.id,
      completo.sesion,
      cuerpo,
    );
    expect(repetido.status).toBe(200);
    expect(
      (
        await ctx.prisma.pagoVenta.findUniqueOrThrow({
          where: { id: cuerpo.id },
        })
      ).subidoPor,
    ).toBe(completo.usuario.id);
    for (const s of [o.cliente, arq])
      expect((await api.validarPago(cuerpo.id, {}, s)).status).toBe(403);

    // Obra cancelada: no se paga otra venta, pero lo subido se valida.
    const otra = await api.ventaElegida(o);
    await api.forzarEstado(o.obra.id, 'CANCELADA');
    esProblema(
      await api.pagarVenta(otra.ventaId, o.obra.id, o.cliente, {
        comprobanteId,
      }),
      409,
      'TRANSICION_INVALIDA',
    );
    const v = await api.validarPago(cuerpo.id);
    expect(v.status, JSON.stringify(v.body)).toBe(200);
  }, 60_000);

  it('concurrencia: dos validaciones del mismo pago, una sola; dos pagos a la vez, uno solo vivo (plan §10)', async () => {
    const o = await api.obraConCliente();
    const { ventaId } = await api.ventaElegida(o);
    const [c1, c2] = [
      await api.subirComprobanteVenta(o.obra.id, o.cliente),
      await api.subirComprobanteVenta(o.obra.id, o.cliente),
    ];
    const pagos = await Promise.all([
      api.pagarVenta(ventaId, o.obra.id, o.cliente, { comprobanteId: c1 }),
      api.pagarVenta(ventaId, o.obra.id, o.cliente, { comprobanteId: c2 }),
    ]);
    expect(pagos.map((x) => x.status).sort((a, b) => a - b)).toEqual([
      201, 409,
    ]);
    const vivo = pagos.find((x) => x.status === 201)!.body.pago as PagoVenta;
    const dobles = await Promise.all([
      api.validarPago(vivo.id),
      api.validarPago(vivo.id),
    ]);
    expect(dobles.map((x) => x.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    expect(
      await ctx.prisma.pagoVenta.count({
        where: { ventaId, reciboNumero: { not: null } },
      }),
    ).toBe(1);
  });

  it('sin stock: el mismo producto se vende en dos obras a la vez (regla 4)', async () => {
    const p = await api.producto();
    const ventasIds: string[] = [];
    for (let i = 0; i < 2; i++) {
      const o = await api.obraConCliente();
      const op = api.opcionCatalogo(p.id, '5');
      const sel = await api.seleccion(o.obra.id, {
        opciones: [api.opcionLibre(), op],
      });
      expect((await api.elegir(sel.id, op.id!, o.cliente)).status).toBe(200);
      ventasIds.push((await api.ventaDe(sel.id))!);
    }
    expect(new Set(ventasIds).size).toBe(2);
  }, 60_000);
});
