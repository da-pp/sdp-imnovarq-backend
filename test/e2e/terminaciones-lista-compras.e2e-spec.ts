// Spec 013, T007: lista de compras de la obra (RF-6, CA-2.3, CA-2.4, regla 5,
// N-061). Una vista calculada que solo ve la Arquitecta consolida pedidos de
// la 009, elecciones (libres y del catálogo, con su venta) y compras directas,
// con el mapeo de estados; la Arquitecta marca la compra de la elección con
// la vía, sin crear compras de la 009 ni gastos de la 012 (H9); elegir una
// opción libre no cambia el presupuesto ni el plan; el `listaCompras` de la
// 009 no cambia.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiMateriales } from './apoyo/materiales.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import {
  apiTerminaciones,
  type ItemLista,
  type VistaTerminaciones,
} from './apoyo/terminaciones.js';

type Lista = {
  items: ItemLista[];
  resumen: { porComprar: number; comprado: number; entregado: number };
};

describe('Terminaciones: lista de compras de la obra (RF-6)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiTerminaciones>;
  let mat: ReturnType<typeof apiMateriales>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiTerminaciones(ctx, arq, adm);
    mat = apiMateriales(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  const lista = async (obraId: string) =>
    api.exigir<Lista>(await api.listaCompras(obraId), 200, 'lista');

  const directa = () => ({
    id: randomUUID(),
    proveedor: 'Sanitarios Norte',
    descripcion: 'Inodoro y bidet',
    fecha: '2027-01-05',
    desde: '14:00',
    hasta: '16:00',
  });

  it('consolida los cuatro orígenes con su estado; el pedido sin aprobar queda fuera; la 009 avanza el pedido y la directa recibida pasa a Entregado; el listaCompras de la 009 no cambia (CA-6.1, CA-2.3, regla 5)', async () => {
    const o = await mat.obraConPedidos();
    const [latex, rodillos] = o.pedidoIds;
    await mat.aprobar(latex);
    const materialesAntes = (
      await api.get(`/obras/${o.obra.id}/materiales`, arq)
    ).body.listaCompras;

    // Elección libre.
    const libre = await api.seleccion(o.obra.id, {
      titulo: 'Grifería baño principal',
    });
    expect(
      (await api.elegir(libre.id, libre.opciones[1].id, o.cliente)).status,
    ).toBe(200);
    // Elección del catálogo, con su venta.
    const cat = await api.ventaElegida(o, {
      producto: { precioVenta: '1000.00', costo: '500.00' },
      cantidad: '2',
    });
    // Compra directa del cliente.
    const d = directa();
    expect(
      (await api.post(`/obras/${o.obra.id}/compras-directas`, d, o.cliente))
        .status,
    ).toBe(201);

    const l = await lista(o.obra.id);
    const por = (origen: string, id: string) =>
      l.items.find((x) => x.origen === origen && x.id === id);
    expect(l.items).toHaveLength(4);
    expect(por('PEDIDO', latex)).toMatchObject({
      descripcion: 'Látex',
      estado: 'POR_COMPRAR',
      enlace: { pedidoId: latex },
    });
    expect(por('PEDIDO', rodillos)).toBeUndefined();
    expect(por('ELECCION', libre.id)).toMatchObject({
      descripcion: 'Grifería baño principal',
      detalle: libre.opciones[1].titulo,
      estado: 'POR_COMPRAR',
      via: null,
      venta: null,
      enlace: { seleccionId: libre.id },
    });
    expect(por('ELECCION', cat.seleccion.id)).toMatchObject({
      estado: 'POR_COMPRAR',
      via: 'CATALOGO',
      venta: { id: cat.ventaId, total: '2000.00', estado: 'POR_COBRAR' },
      enlace: { seleccionId: cat.seleccion.id },
    });
    expect(por('COMPRA_DIRECTA', d.id)).toMatchObject({
      descripcion: 'Inodoro y bidet',
      estado: 'COMPRADO',
      enlace: { entregaId: d.id },
    });
    expect(l.resumen).toEqual({ porComprar: 3, comprado: 1, entregado: 0 });
    // Orden: estado y después fecha.
    expect(l.items.map((x) => x.estado)).toEqual([
      'POR_COMPRAR',
      'POR_COMPRAR',
      'POR_COMPRAR',
      'COMPRADO',
    ]);

    // El listaCompras de la 009 no cambia con las elecciones ni la directa.
    expect(
      (await api.get(`/obras/${o.obra.id}/materiales`, arq)).body.listaCompras,
    ).toEqual(materialesAntes);
    expect(materialesAntes.map((x: { id: string }) => x.id)).toEqual([latex]);

    // La 009 registra la compra del pedido: pasa a Comprado.
    const compra = await mat.registrarCompra(o.obra.id, {
      pedidoIds: [latex],
      proveedor: 'Pinturería Centro',
      monto: '50000.00',
      moneda: 'ARS',
      paga: 'ESTUDIO',
      entrega: mat.entrega(o.contratista.usuarioId),
    });
    expect(compra.status, JSON.stringify(compra.body)).toBe(201);
    // La directa recibida pasa a Entregado.
    const foto = await mat.subirFotoEntrega(d.id, o.cliente);
    expect(
      (
        await mat.recibir(d.id, o.cliente, {
          resultado: 'RECIBIDO',
          fotoIds: [foto],
        })
      ).status,
    ).toBe(200);
    const l2 = await lista(o.obra.id);
    expect(
      l2.items.find((x) => x.origen === 'PEDIDO' && x.id === latex)?.estado,
    ).toBe('COMPRADO');
    expect(
      l2.items.find((x) => x.origen === 'COMPRA_DIRECTA' && x.id === d.id)
        ?.estado,
    ).toBe('ENTREGADO');
    expect(l2.resumen).toEqual({ porComprar: 2, comprado: 1, entregado: 1 });
  }, 90_000);

  it('marcar la compra: opción libre exige vía al salir de Por comprar (400), con CUENTA_CLIENTE 200, después ENTREGADO; no vuelve atrás; no crea compras de la 009 ni gastos de la 012; el cliente ve el estado (CA-2.3, CA-2.4, H8, H9)', async () => {
    const o = await api.obraConCliente();
    const s = await api.seleccion(o.obra.id);
    esProblema(
      await api.marcarCompra(s.id, 'COMPRADO', 'ESTUDIO'),
      409,
      'TRANSICION_INVALIDA',
    );
    await api.elegir(s.id, s.opciones[0].id, o.cliente);
    const antes = {
      compras: await ctx.prisma.compraMaterial.count({
        where: { obraId: o.obra.id },
      }),
      gastos: await ctx.prisma.gastoCliente.count({
        where: { cuenta: { obraId: o.obra.id } },
      }),
    };

    esProblema(await api.marcarCompra(s.id, 'COMPRADO'), 400, 'VALIDACION');
    esProblema(
      await api.marcarCompra(s.id, 'COMPRADO', 'CATALOGO'),
      400,
      'VALIDACION',
    );
    const r = await api.marcarCompra(s.id, 'COMPRADO', 'CUENTA_CLIENTE');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      estado: 'ELEGIDA',
      estadoCompra: 'COMPRADO',
      via: 'CUENTA_CLIENTE',
    });
    expect(
      await ctx.prisma.seleccion.findUniqueOrThrow({ where: { id: s.id } }),
    ).toMatchObject({
      compraActualizadaPor: arq.usuarioId,
      viaCompra: 'CUENTA_CLIENTE',
    });
    expect((await api.auditoria(s.id)).map((x) => x.accion)).toContain(
      'TERMINACIONES_COMPRA_ACTUALIZADA',
    );

    const e = await api.marcarCompra(s.id, 'ENTREGADO');
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    expect(e.body).toMatchObject({
      estadoCompra: 'ENTREGADO',
      via: 'CUENTA_CLIENTE',
    });
    esProblema(
      await api.marcarCompra(s.id, 'COMPRADO'),
      409,
      'TRANSICION_INVALIDA',
    );
    esProblema(
      await api.marcarCompra(s.id, 'ENTREGADO', undefined, arq, 0),
      409,
      'SELECCION_MODIFICADA',
    );

    expect({
      compras: await ctx.prisma.compraMaterial.count({
        where: { obraId: o.obra.id },
      }),
      gastos: await ctx.prisma.gastoCliente.count({
        where: { cuenta: { obraId: o.obra.id } },
      }),
    }).toEqual(antes);

    // El cliente ve el estado de compra en su elección.
    const v = await api.vista(o.obra.id, o.cliente);
    expect(
      (v.body as VistaTerminaciones).selecciones.find((x) => x.id === s.id),
    ).toMatchObject({ estadoCompra: 'ENTREGADO' });

    // Salto permitido: de Por comprar a Entregado, con vía.
    const s2 = await api.seleccion(o.obra.id);
    await api.elegir(s2.id, s2.opciones[0].id, o.cliente);
    expect(
      (await api.marcarCompra(s2.id, 'ENTREGADO', 'COMPRA_DIRECTA')).status,
    ).toBe(200);
  });

  it('opción del catálogo: la vía es CATALOGO aunque no venga; otra vía 400 (CA-2.4, H9)', async () => {
    const o = await api.obraConCliente();
    const cat = await api.ventaElegida(o);
    esProblema(
      await api.marcarCompra(cat.seleccion.id, 'COMPRADO', 'ESTUDIO'),
      400,
      'VALIDACION',
    );
    const r = await api.marcarCompra(cat.seleccion.id, 'COMPRADO');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ estadoCompra: 'COMPRADO', via: 'CATALOGO' });
  });

  it('marcar la compra se permite en cualquier estado de la obra salvo Cancelada; solo la Arquitecta (H11)', async () => {
    const o = await api.obraConDisenador();
    const s = await api.seleccion(o.obra.id);
    await api.elegir(s.id, s.opciones[0].id, o.cliente);
    for (const ses of [o.cliente, adm, o.dis])
      expect(
        (await api.marcarCompra(s.id, 'COMPRADO', 'ESTUDIO', ses)).status,
      ).toBe(403);
    await api.forzarEstado(o.obra.id, 'FINALIZADA');
    expect((await api.marcarCompra(s.id, 'COMPRADO', 'ESTUDIO')).status).toBe(
      200,
    );
    await api.forzarEstado(o.obra.id, 'CANCELADA');
    esProblema(
      await api.marcarCompra(s.id, 'ENTREGADO'),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('elegir una opción libre no cambia el presupuesto, el plan, las cuotas ni la cuenta del cliente, y no crea venta ni gasto (CA-2.4, regla 3)', async () => {
    const o = await api.obraConCliente();
    const presupuestoId = o.presupuesto.id;
    const foto = async () => ({
      presupuesto: (await api.get(`/presupuestos/${presupuestoId}`, arq)).body,
      cuotas: await ctx.prisma.cuota.findMany({
        where: { presupuestoId },
        orderBy: { numero: 'asc' },
        select: { id: true, estado: true, monto: true, version: true },
      }),
      cuenta: (await api.get('/estado-de-cuenta', o.cliente)).body,
      carpeta: (await api.get(`/obras/${o.obra.id}`, arq)).body.resumen.pagos,
      ventas: await ctx.prisma.venta.count({ where: { obraId: o.obra.id } }),
      gastos: await ctx.prisma.gastoCliente.count({
        where: { cuenta: { obraId: o.obra.id } },
      }),
    });
    const antes = await foto();
    const s = await api.seleccion(o.obra.id, {
      opciones: [
        api.opcionLibre({ precioOrientativo: '999999.99' }),
        api.opcionLibre(),
      ],
    });
    expect((await api.elegir(s.id, s.opciones[0].id, o.cliente)).status).toBe(
      200,
    );
    expect(await foto()).toEqual(antes);
  });

  it('solo la Arquitecta ve la lista: Administración, cliente, contacto, Diseñador, Contratista y Sis 403 (H8)', async () => {
    const o = await api.obraConDisenador();
    const completo = await api.contacto(o.ficha.id, 'COMPLETO');
    const quienes: Record<string, Sesion> = {
      adm,
      cliente: o.cliente,
      completo: completo.sesion,
      dis: o.dis,
      contratista: await sesionComo(ctx, 'CONTRATISTA'),
      sis: await sesionComo(ctx, 'SISTEMA'),
    };
    const obtenido: Record<string, number> = {};
    for (const [quien, s] of Object.entries(quienes))
      obtenido[quien] = (await api.listaCompras(o.obra.id, s)).status;
    expect(obtenido).toEqual(
      Object.fromEntries(Object.keys(obtenido).map((k) => [k, 403])),
    );
    expect((await api.listaCompras(o.obra.id)).status).toBe(200);
  });
});
