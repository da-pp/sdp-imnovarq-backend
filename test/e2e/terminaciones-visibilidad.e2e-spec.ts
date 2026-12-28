// Spec 013, T007: qué ve y qué hace cada perfil en terminaciones y en el
// catálogo del estudio (plan §6.7 y §6.9, Const. II y IV). Los seis perfiles,
// un contacto Completo y uno Solo lectura, un Diseñador asignado y otro no, y
// el cliente de otra obra; el Diseñador no ve precios, links, ventas,
// comentarios ni visitas (CA-2.5, H14); Administración solo ve ventas (H15);
// el cliente nunca recibe costo, margen, proveedor, producto ni ids internos
// (regla 1); `puedo` sale del backend; cada acción deja su auditoría.
import { randomUUID } from 'node:crypto';
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import {
  apiTerminaciones,
  claves,
  type RespuestaPago,
  type Seleccion,
  type VistaTerminaciones,
} from './apoyo/terminaciones.js';

/** Claves que el cliente nunca recibe (regla 1, plan §6.7). */
const PROHIBIDAS_CLIENTE = [
  'costo',
  'costoUnitario',
  'margen',
  'proveedor',
  'productoId',
  'producto',
  'creadaPor',
  'elegidaPor',
  'subidoPor',
  'revisadoPor',
  'usuarioId',
];

/** Claves que el Diseñador nunca recibe (CA-2.5, H14). */
const PROHIBIDAS_DISENADOR = [
  'precioOrientativo',
  'precioVenta',
  'total',
  'link',
  'venta',
  'via',
  'comentarios',
  'visitas',
  'costo',
  'margen',
  'producto',
  'proveedor',
];

describe('Visibilidad de terminaciones y del catálogo por perfil (plan §6.9)', () => {
  let ctx: Contexto;
  let api: ReturnType<typeof apiTerminaciones>;
  const s: Record<string, Sesion> = {};
  const ids: Record<string, string> = {};
  const internos: string[] = [];

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    s.adm = await sesionComo(ctx, 'ADMINISTRACION');
    s.arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiTerminaciones(ctx, s.arq, s.adm);
    const ok = <T>(r: { status: number; body: unknown }, st = 200) =>
      api.exigir<T>(r, st, 'preparación');

    const o = await api.obraConDisenador();
    ids.obra = o.obra.id;
    s.cliente = o.cliente;
    s.dis = o.dis;
    s.completo = (await api.contacto(o.ficha.id, 'COMPLETO')).sesion;
    s.lectura = (await api.contacto(o.ficha.id, 'SOLO_LECTURA')).sesion;
    s.disOtro = await sesionComo(ctx, 'DISENADOR');
    s.contratista = await sesionComo(ctx, 'CONTRATISTA');
    s.sis = await sesionComo(ctx, 'SISTEMA');
    s.otro = (await api.obraConCliente()).cliente;

    // Catálogo.
    const p = await api.producto();
    ids.producto = p.id;
    ids.fotoProducto = await api.fotoProducto(p.id);
    ok(await api.editarProducto(p.id, { costo: '80000.00' }));

    // Selección libre elegida, comentada y comprada.
    ids.fotoOpcion = await api.fotoOpcion(ids.obra);
    const libre = await api.seleccion(ids.obra, {
      opciones: [
        api.opcionLibre({
          fotoId: ids.fotoOpcion,
          link: undefined,
          recomendada: true,
        }),
        api.opcionLibre(),
      ],
    });
    ids.libre = libre.id;
    ids.opcionLibre = libre.opciones[0].id;
    ok(await api.elegir(libre.id, ids.opcionLibre, s.cliente));
    ok(await api.comentar(libre.id, '¿Llega en enero?', s.cliente), 201);
    ok(await api.comentar(libre.id, 'Sí', s.arq), 201);
    ok(await api.marcarCompra(libre.id, 'COMPRADO', 'CUENTA_CLIENTE'));

    // Selección del catálogo elegida, con un pago rechazado y otro validado.
    const cat = await api.ventaElegida(o);
    ids.cat = cat.seleccion.id;
    ids.opcionCat = cat.opcionId;
    ids.venta = cat.ventaId;
    ids.productoCat = cat.producto.id;
    ids.rechazado = (await api.pagoVenta(ids.venta, ids.obra, s.cliente)).id;
    ok(await api.rechazarPago(ids.rechazado, 'Ilegible'));
    ids.validado = (await api.cobrar(ids.venta, ids.obra, s.cliente)).pago.id;

    // Reabierta (venta anulada), prorrogada y que queda Abierta.
    const reab = await api.ventaElegida(o);
    ids.abierta = reab.seleccion.id;
    ids.opcionAbierta = reab.opcionId;
    ids.ventaAnulada = reab.ventaId;
    ok(await api.reabrir(ids.abierta, 'Otro color'));
    ok(await api.prorrogar(ids.abierta, api.hoy(30)));

    // Cancelada.
    const canc = await api.seleccion(ids.obra);
    ids.cancelada = canc.id;
    ok(await api.cancelar(canc.id, 'Se cambió el diseño'));

    // Venta cobrada con pago manual y otra con un pago subido.
    const manual = await api.ventaElegida(o);
    ids.ventaManual = manual.ventaId;
    ids.manual = ok<RespuestaPago>(
      await api.pagoManualVenta(manual.ventaId, ids.obra),
      201,
    ).pago.id;
    const subida = await api.ventaElegida(o);
    ids.ventaSubida = subida.ventaId;
    ids.subido = (await api.pagoVenta(subida.ventaId, ids.obra, s.cliente)).id;

    // Visitas: una modificada y otra cancelada.
    ids.visita = (await api.visita(ids.obra)).id;
    ok(await api.modificarVisita(ids.visita, { lugar: 'Otro local' }));
    ids.visitaCancelada = (await api.visita(ids.obra)).id;
    ok(await api.cancelarVisita(ids.visitaCancelada, 'Llueve'));

    internos.push(
      s.arq.usuarioId,
      s.adm.usuarioId,
      s.dis.usuarioId,
      ids.producto,
      ids.productoCat,
      reab.producto.id,
      manual.producto.id,
      subida.producto.id,
    );
  }, 180_000);
  afterAll(() => ctx?.cerrar());

  const CLIENTES = ['cliente', 'completo', 'lectura'];
  const TODOS = [
    'arq',
    'adm',
    ...CLIENTES,
    'dis',
    'disOtro',
    'contratista',
    'sis',
    'otro',
  ];

  /** Ni claves prohibidas ni ids internos en una respuesta al cliente. */
  const sinInternos = (body: unknown, quien: string) => {
    const k = claves(body);
    for (const c of PROHIBIDAS_CLIENTE)
      expect(k.has(c), `${quien}: ${c}`).toBe(false);
    const texto = JSON.stringify(body);
    for (const id of internos)
      expect(texto.includes(id), `${quien}: ${id}`).toBe(false);
  };

  it('lecturas: cada perfil recibe 200, 403 o 404 (Const. II, H8, H14, H15)', async () => {
    const tabla = (ok: Record<string, number>) =>
      Object.fromEntries(TODOS.map((p) => [p, ok[p] ?? 403]));
    const deLaObra = tabla({
      arq: 200,
      cliente: 200,
      completo: 200,
      lectura: 200,
      dis: 200,
      disOtro: 404,
      otro: 404,
    });
    const deLaVenta = tabla({
      arq: 200,
      adm: 200,
      cliente: 200,
      completo: 200,
      lectura: 200,
      otro: 404,
    });
    const rutas: Record<string, Record<string, number>> = {
      [`/obras/${ids.obra}/terminaciones`]: deLaObra,
      [`/selecciones/${ids.libre}`]: deLaObra,
      [`/selecciones/${ids.cat}`]: deLaObra,
      [`/opciones-seleccion/${ids.opcionLibre}/fotos/${ids.fotoOpcion}`]:
        deLaObra,
      [`/catalogo-estudio/ventas/${ids.venta}`]: deLaVenta,
      [`/catalogo-estudio/pagos/${ids.validado}/comprobante`]: deLaVenta,
      [`/catalogo-estudio/pagos/${ids.validado}/recibo`]: deLaVenta,
      '/catalogo-estudio/ventas': tabla({ arq: 200, adm: 200 }),
      '/catalogo-estudio/pagos?estado=SUBIDO': tabla({ adm: 200 }),
      '/catalogo-estudio/productos': tabla({ arq: 200 }),
      [`/catalogo-estudio/productos/${ids.producto}/fotos/${ids.fotoProducto}`]:
        tabla({ arq: 200 }),
      [`/obras/${ids.obra}/lista-compras`]: tabla({ arq: 200 }),
      [`/visitas-compras?desde=${encodeURIComponent(new Date().toISOString())}&hasta=${encodeURIComponent(new Date(Date.now() + 30 * 86_400_000).toISOString())}`]:
        tabla({ arq: 200 }),
    };
    const obtenido: Record<string, Record<string, number>> = {};
    for (const [ruta, esperado] of Object.entries(rutas)) {
      obtenido[ruta] = {};
      for (const p of Object.keys(esperado))
        obtenido[ruta][p] = (await api.descargar(ruta, s[p])).status;
    }
    expect(obtenido).toEqual(rutas);
  }, 60_000);

  it('el Diseñador asignado ve las selecciones y la opción elegida sin precios, links, ventas, comentarios ni visitas (CA-2.5, H14)', async () => {
    const v = await api.vista(ids.obra, s.dis);
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    const vista = v.body as VistaTerminaciones;
    const k = claves(v.body);
    for (const c of PROHIBIDAS_DISENADOR)
      expect(k.has(c), `vista: ${c}`).toBe(false);
    expect(vista.puedo).toEqual({ crear: false, agendar: false });
    expect(vista.selecciones.find((x) => x.id === ids.libre)).toMatchObject({
      estado: 'ELEGIDA',
      opcionElegidaId: ids.opcionLibre,
      estadoCompra: 'COMPRADO',
      puedo: {
        elegir: false,
        comentar: false,
        pagar: false,
        prorrogar: false,
        cancelar: false,
        reabrir: false,
        marcarCompra: false,
      },
    });
    expect(
      vista.selecciones.find((x) => x.id === ids.cat)?.opcionElegidaId,
    ).toBe(ids.opcionCat);
    for (const id of [ids.libre, ids.cat]) {
      const d = await api.detalle(id, s.dis);
      expect(d.status).toBe(200);
      const kd = claves(d.body);
      for (const c of PROHIBIDAS_DISENADOR)
        expect(kd.has(c), `detalle ${id}: ${c}`).toBe(false);
    }
  });

  it('el cliente y sus contactos no reciben costo, margen, proveedor, producto ni ids internos en ninguna ruta, y ven el precio de venta y el orientativo (regla 1, CA-3.2, CA-4.1)', async () => {
    for (const p of CLIENTES) {
      const rutas = [
        `/obras/${ids.obra}/terminaciones`,
        `/selecciones/${ids.libre}`,
        `/selecciones/${ids.cat}`,
        `/selecciones/${ids.abierta}`,
        `/catalogo-estudio/ventas/${ids.venta}`,
        `/catalogo-estudio/ventas/${ids.ventaManual}`,
      ];
      for (const ruta of rutas) {
        const r = await api.get(ruta, s[p]);
        expect(r.status, `${p} ${ruta}`).toBe(200);
        sinInternos(r.body, `${p} ${ruta}`);
      }
      const cat = (await api.detalle(ids.cat, s[p])).body as Seleccion;
      expect(cat.opciones.find((x) => x.id === ids.opcionCat)).toMatchObject({
        delCatalogo: true,
        precioVenta: expect.any(String),
        total: expect.any(String),
      });
      expect(cat.venta).toMatchObject({
        id: ids.venta,
        estado: 'COBRADA',
        pago: {
          id: ids.validado,
          estado: 'VALIDADO',
          recibo: { numero: expect.any(String) },
        },
      });
      const libre = (await api.detalle(ids.libre, s[p])).body as Seleccion;
      expect(libre.opciones[0].precioOrientativo).toBe('85000.00');
      expect(libre.comentarios).toHaveLength(2);
      const v = (await api.vista(ids.obra, s[p])).body as VistaTerminaciones;
      expect(v.visitas!.map((x) => x.id).sort()).toEqual(
        [ids.visita, ids.visitaCancelada].sort(),
      );
    }
  });

  it('las respuestas de escritura al cliente tampoco traen datos internos (regla 1)', async () => {
    const o = await api.obraConCliente();
    const completo = await api.contacto(o.ficha.id, 'COMPLETO');
    const p = await api.producto();
    internos.push(p.id);
    const op = api.opcionCatalogo(p.id, '1');
    const sel = await api.seleccion(o.obra.id, {
      opciones: [api.opcionLibre(), op],
    });
    const c = await api.comentar(sel.id, 'Hola', completo.sesion);
    expect(c.status).toBe(201);
    sinInternos(c.body, 'comentar');
    const e = await api.elegir(sel.id, op.id!, completo.sesion);
    expect(e.status).toBe(200);
    sinInternos(e.body, 'elegir');
    const ventaId = (await api.ventaDe(sel.id))!;
    const pg = await api.pagarVenta(ventaId, o.obra.id, completo.sesion);
    expect(pg.status).toBe(201);
    sinInternos(pg.body, 'pagar');
  });

  it('Administración ve las ventas con costo y margen y su panel; no ve selecciones, productos ni la lista (CA-4.3, H15)', async () => {
    const v = await api.venta(ids.venta, s.adm);
    expect(v.status).toBe(200);
    expect(v.body).toMatchObject({
      id: ids.venta,
      costo: expect.any(String),
      margen: expect.any(String),
      estado: 'COBRADA',
    });
    const panel = await api.get('/catalogo-estudio/pagos?estado=SUBIDO', s.adm);
    expect(
      (panel.body as { pago: { id: string } }[]).map((x) => x.pago.id),
    ).toContain(ids.subido);
    for (const ruta of [
      `/obras/${ids.obra}/terminaciones`,
      `/selecciones/${ids.libre}`,
      '/catalogo-estudio/productos',
      `/obras/${ids.obra}/lista-compras`,
    ])
      expect((await api.get(ruta, s.adm)).status, ruta).toBe(403);
  });

  it('`puedo` sale del backend según el perfil y el permiso del contacto (plan §6.7)', async () => {
    const puedo = async (p: string) => {
      const v = (await api.vista(ids.obra, s[p])).body as VistaTerminaciones;
      return {
        vista: v.puedo,
        abierta: v.selecciones.find((x) => x.id === ids.abierta)!.puedo,
      };
    };
    const nada = {
      elegir: false,
      comentar: false,
      pagar: false,
      prorrogar: false,
      cancelar: false,
      reabrir: false,
      marcarCompra: false,
    };
    expect((await puedo('arq')).vista).toEqual({ crear: true, agendar: true });
    expect((await puedo('arq')).abierta).toEqual({
      ...nada,
      comentar: true,
      prorrogar: true,
      cancelar: true,
    });
    for (const p of ['cliente', 'completo']) {
      const x = await puedo(p);
      expect(x.vista).toEqual({ crear: false, agendar: false });
      expect(x.abierta).toEqual({ ...nada, elegir: true, comentar: true });
    }
    const l = await puedo('lectura');
    expect(l.abierta).toEqual(nada);
  });

  it('escrituras: Diseñador, Contratista y Sis 403 en todo; Solo lectura 403 al elegir, comentar y pagar; el cliente de otra obra 404 (plan §6.9)', async () => {
    const escrituras: [string, object][] = [
      [`/obras/${ids.obra}/selecciones`, api.cuerpoSeleccion()],
      [`/selecciones/${ids.abierta}/cancelar`, { version: 0, motivo: 'x' }],
      [`/selecciones/${ids.libre}/reabrir`, { version: 0, motivo: 'x' }],
      [`/selecciones/${ids.libre}/compra`, { version: 0, estado: 'ENTREGADO' }],
      [`/obras/${ids.obra}/visitas-compras`, api.cuerpoVisita()],
      [`/visitas-compras/${ids.visita}/cancelar`, { version: 0, motivo: 'x' }],
      [
        `/catalogo-estudio/pagos/${ids.subido}/validar`,
        { version: 0, fechaAcreditacion: api.hoy() },
      ],
      [
        `/catalogo-estudio/pagos/${ids.subido}/rechazar`,
        { version: 0, motivo: 'x' },
      ],
      [`/catalogo-estudio/productos`, api.cuerpoProducto()],
      // Las del cliente.
      [
        `/selecciones/${ids.abierta}/elegir`,
        { version: 0, opcionId: ids.opcionAbierta },
      ],
      [
        `/selecciones/${ids.abierta}/comentarios`,
        { id: randomUUID(), texto: 'x' },
      ],
      [
        `/catalogo-estudio/ventas/${ids.ventaSubida}/pagos`,
        { id: randomUUID(), fecha: api.hoy(), comprobanteId: randomUUID() },
      ],
    ];
    const delCliente = escrituras.slice(-3);
    const obtenido: Record<string, number> = {};
    for (const p of ['dis', 'contratista', 'sis'])
      for (const [ruta, cuerpo] of escrituras)
        obtenido[`${p} ${ruta}`] = (await api.post(ruta, cuerpo, s[p])).status;
    for (const [ruta, cuerpo] of delCliente)
      obtenido[`lectura ${ruta}`] = (
        await api.post(ruta, cuerpo, s.lectura)
      ).status;
    expect(obtenido).toEqual(
      Object.fromEntries(Object.keys(obtenido).map((k) => [k, 403])),
    );
    for (const [ruta, cuerpo] of delCliente)
      expect((await api.post(ruta, cuerpo, s.otro)).status, ruta).toBe(404);
    expect(
      (
        await ctx.prisma.seleccion.findUniqueOrThrow({
          where: { id: ids.abierta },
        })
      ).estado,
    ).toBe('ABIERTA');
  });

  it('cada acción deja su fila de auditoría con entidad, obra e IP (Const. IV)', async () => {
    const todas = await ctx.prisma.registroAuditoria.findMany({
      where: {
        OR: [{ obraId: ids.obra }, { entidadId: ids.producto }],
      },
    });
    const de = (accion: string, entidadId: string) =>
      todas.filter((f) => f.accion === accion && f.entidadId === entidadId);
    const esperado: [string, string, string, string | null][] = [
      ['CATALOGO_PRODUCTO_CREADO', 'producto-catalogo', ids.producto, null],
      ['CATALOGO_PRODUCTO_EDITADO', 'producto-catalogo', ids.producto, null],
      ['TERMINACIONES_SELECCION_CREADA', 'seleccion', ids.libre, ids.obra],
      ['TERMINACIONES_ELECCION', 'seleccion', ids.libre, ids.obra],
      ['TERMINACIONES_COMPRA_ACTUALIZADA', 'seleccion', ids.libre, ids.obra],
      ['TERMINACIONES_SELECCION_REABIERTA', 'seleccion', ids.abierta, ids.obra],
      [
        'TERMINACIONES_SELECCION_PRORROGADA',
        'seleccion',
        ids.abierta,
        ids.obra,
      ],
      [
        'TERMINACIONES_SELECCION_CANCELADA',
        'seleccion',
        ids.cancelada,
        ids.obra,
      ],
      ['CATALOGO_VENTA_CREADA', 'venta', ids.venta, ids.obra],
      ['CATALOGO_VENTA_ANULADA', 'venta', ids.ventaAnulada, ids.obra],
      ['CATALOGO_COMPROBANTE_SUBIDO', 'pago-venta', ids.validado, ids.obra],
      ['CATALOGO_PAGO_VALIDADO', 'pago-venta', ids.validado, ids.obra],
      ['CATALOGO_COMPROBANTE_RECHAZADO', 'pago-venta', ids.rechazado, ids.obra],
      ['CATALOGO_PAGO_MANUAL', 'pago-venta', ids.manual, ids.obra],
      ['TERMINACIONES_VISITA_AGENDADA', 'visita-compras', ids.visita, ids.obra],
      [
        'TERMINACIONES_VISITA_MODIFICADA',
        'visita-compras',
        ids.visita,
        ids.obra,
      ],
      [
        'TERMINACIONES_VISITA_CANCELADA',
        'visita-compras',
        ids.visitaCancelada,
        ids.obra,
      ],
    ];
    for (const [accion, entidad, entidadId, obraId] of esperado) {
      const f = de(accion, entidadId);
      expect(f, `${accion} ${entidadId}`).toHaveLength(1);
      expect(f[0]).toMatchObject({ entidad, obraId, ip: expect.any(String) });
    }
  });
});
