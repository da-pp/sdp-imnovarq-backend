// Spec 012, T007: qué ve y qué hace cada perfil en los gastos del cliente
// (plan §6.9, Const. II). Los seis perfiles, un contacto Completo y uno Solo
// lectura recorren lecturas y escrituras; `puedo` sale del backend; el cliente
// no ve los datos internos de la compra de la 009 (pedidos, tareas,
// contratistas, ids de usuarios internos); cada acción deja su fila de
// auditoría con entidad, obra e IP (Const. IV).
import { randomUUID } from 'node:crypto';
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import {
  apiGastosCliente,
  claves,
  type Vista,
} from './apoyo/gastos-cliente.js';
import { diaArgentina } from './apoyo/legajos.js';
import { apiMateriales } from './apoyo/materiales.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

/** Claves que el cliente nunca recibe (plan §6.7 y §6.9). */
const INTERNAS = [
  'compraId',
  'pedidos',
  'pedidoIds',
  'tareas',
  'tareaId',
  'contratista',
  'contratistaId',
  'cargadoPor',
  'solicitadaPor',
  'respondidaPor',
  'subidoPor',
  'revisadoPor',
  'creadaPor',
  'usuarioId',
];

describe('Visibilidad de los gastos del cliente por perfil (plan §6.9)', () => {
  let ctx: Contexto;
  let api: ReturnType<typeof apiGastosCliente>;
  const s: Record<string, Sesion> = {};
  const ids: Record<string, string> = {};
  const internos: string[] = [];

  const exigir = (r: { status: number; body: unknown }, status: number) => {
    if (r.status !== status)
      throw new Error(`${r.status} ${JSON.stringify(r.body)}`);
    return r.body as Record<string, any>;
  };

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    s.adm = await sesionComo(ctx, 'ADMINISTRACION');
    s.arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiGastosCliente(ctx, s.arq, s.adm);
    const mat = apiMateriales(ctx, s.arq, s.adm);

    const o = await mat.obraConPedidos();
    for (const id of o.pedidoIds) await mat.aprobar(id);
    ids.obra = o.obra.id;
    s.cliente = o.cliente;
    s.contratista = o.contratista;
    s.completo = (await api.contacto(o.ficha.id, 'COMPLETO')).sesion;
    s.lectura = (await api.contacto(o.ficha.id, 'SOLO_LECTURA')).sesion;
    s.dis = await sesionComo(ctx, 'DISENADOR');
    s.sis = await sesionComo(ctx, 'SISTEMA');
    s.otro = (await api.obraConCliente()).cliente;

    const c = await api.cuenta(ids.obra, 'ARS');
    ids.cuenta = c.id;
    ids.gasto = (
      await api.gasto(ids.cuenta, ids.obra, { monto: '1000.00' })
    ).id;
    for (const k of ['aceptado', 'rechazado', 'pendiente'])
      ids[k] = (
        await api.gasto(ids.cuenta, ids.obra, {
          monto: '500.00',
          sinTicket: true,
        })
      ).id;
    exigir(await api.aceptarGasto(ids.aceptado, s.cliente), 200);
    exigir(await api.rechazarGasto(ids.rechazado, 'No', s.cliente), 200);
    for (const k of ['aprobada', 'rechazada', 'porAprobar'])
      ids[k] = (await api.solicitud(ids.cuenta)).id;
    exigir(await api.aprobarSolicitud(ids.aprobada, s.cliente), 200);
    exigir(await api.rechazarSolicitud(ids.rechazada, 'No', s.cliente), 200);

    // Compra de la 009 que paga el cliente, bajo el umbral.
    const compra = exigir(
      await mat.registrarCompra(ids.obra, {
        pedidoIds: o.pedidoIds,
        proveedor: 'Pinturería Centro',
        monto: '50000.00',
        moneda: 'ARS',
        paga: 'CLIENTE',
        entrega: mat.entrega(o.contratista.usuarioId),
      }),
      201,
    );
    ids.compra = compra.id as string;
    ids.gastoCompra = (
      await ctx.prisma.gastoCliente.findUniqueOrThrow({
        where: { compraId: ids.compra },
      })
    ).id;

    const validado = await api.acreditar(
      ids.cuenta,
      ids.obra,
      s.cliente,
      '1000.00',
    );
    ids.movimiento = validado.movimiento.id;
    ids.rechazadoMov = (
      await api.pago(ids.cuenta, ids.obra, s.cliente, '10.00')
    ).id;
    exigir(await api.rechazarMovimiento(ids.rechazadoMov, 'Ilegible'), 200);
    ids.subido = (await api.pago(ids.cuenta, ids.obra, s.cliente, '20.00')).id;
    ids.manual = exigir(
      await api.pagoManual(ids.cuenta, ids.obra, { monto: '60000.00' }),
      201,
    ).movimiento.id;
    ids.devolucion = exigir(
      await api.devolver(ids.cuenta, ids.obra, { monto: '1000.00' }),
      201,
    ).movimiento.id;

    internos.push(
      s.arq.usuarioId,
      s.adm.usuarioId,
      o.contratista.usuarioId,
      o.tareaId,
      ids.compra,
      ...o.pedidoIds,
    );
  }, 120_000);
  afterAll(() => ctx?.cerrar());

  /** Ni claves internas (plan §6.7) ni ids internos en una respuesta al cliente. */
  const sinInternos = (body: unknown, quien: string) => {
    const k = claves(body);
    for (const c of INTERNAS) expect(k.has(c), `${quien}: ${c}`).toBe(false);
    const texto = JSON.stringify(body);
    for (const id of internos)
      expect(texto.includes(id), `${quien}: ${id}`).toBe(false);
  };

  const CLIENTES = ['cliente', 'completo', 'lectura'];
  const EXTERNOS = ['dis', 'contratista', 'sis'];

  /** Lecturas: quién recibe 200 y qué reciben los demás. */
  const rutas = (): { ruta: string; esperado: Record<string, number> }[] => {
    const deLaObra = (ruta: string) => ({
      ruta,
      esperado: {
        arq: 200,
        adm: 200,
        ...Object.fromEntries(CLIENTES.map((p) => [p, 200])),
        ...Object.fromEntries(EXTERNOS.map((p) => [p, 403])),
        otro: 404,
      },
    });
    const solo = (ruta: string, ok: string[]) => ({
      ruta,
      esperado: Object.fromEntries(
        ['arq', 'adm', ...CLIENTES, ...EXTERNOS, 'otro'].map((p) => [
          p,
          ok.includes(p) ? 200 : 403,
        ]),
      ),
    });
    return [
      deLaObra(`/obras/${ids.obra}/cuenta-cliente`),
      deLaObra(`/gastos-cliente/${ids.gasto}/ticket`),
      deLaObra(`/movimientos-cuenta/${ids.movimiento}/comprobante`),
      deLaObra(`/movimientos-cuenta/${ids.movimiento}/recibo`),
      solo('/gastos-cliente/cuentas', ['arq', 'adm']),
      solo('/gastos-cliente/comprobantes?estado=SUBIDO', ['adm']),
    ];
  };

  it('lecturas: cada perfil recibe 200, 403 o 404 (Const. II)', async () => {
    const obtenido: Record<string, Record<string, number>> = {};
    const esperado: Record<string, Record<string, number>> = {};
    for (const r of rutas()) {
      esperado[r.ruta] = r.esperado;
      obtenido[r.ruta] = {};
      for (const p of Object.keys(r.esperado))
        obtenido[r.ruta][p] = (await api.descargar(r.ruta, s[p])).status;
    }
    expect(obtenido).toEqual(esperado);
  });

  it('`puedo` sale del backend según el perfil y el permiso del contacto (plan §6.1)', async () => {
    const puedo = async (p: string) =>
      ((await api.vista(ids.obra, s[p])).body as Vista).puedo;
    const nada = {
      configurar: false,
      solicitar: false,
      cargarGasto: false,
      decidir: false,
      pagar: false,
      validar: false,
      registrarPago: false,
      devolver: false,
    };
    expect(await puedo('arq')).toEqual({
      ...nada,
      configurar: true,
      solicitar: true,
      cargarGasto: true,
    });
    expect(await puedo('adm')).toEqual({
      ...nada,
      validar: true,
      registrarPago: true,
      devolver: true,
    });
    for (const p of ['cliente', 'completo'])
      expect(await puedo(p)).toEqual({ ...nada, decidir: true, pagar: true });
    expect(await puedo('lectura')).toEqual(nada);
  });

  it('escrituras: Diseñador, Contratista y Sis 403 en todo; Solo lectura 403 al decidir y pagar; el cliente de otra obra 404 (plan §6.9)', async () => {
    const escrituras: [string, object][] = [
      [`/cuentas-cliente/${ids.cuenta}/solicitudes`, {}],
      [`/cuentas-cliente/${ids.cuenta}/gastos`, {}],
      [`/solicitudes-gasto/${ids.porAprobar}/aprobar`, { version: 0 }],
      [
        `/solicitudes-gasto/${ids.porAprobar}/rechazar`,
        { version: 0, motivo: 'x' },
      ],
      [`/gastos-cliente/${ids.pendiente}/aceptar`, { version: 0 }],
      [
        `/gastos-cliente/${ids.pendiente}/rechazar`,
        { version: 0, motivo: 'x' },
      ],
      [
        `/cuentas-cliente/${ids.cuenta}/pagos`,
        {
          id: randomUUID(),
          monto: '1.00',
          fecha: diaArgentina(),
          comprobanteId: randomUUID(),
        },
      ],
      [
        `/movimientos-cuenta/${ids.subido}/validar`,
        {
          version: 0,
          montoAcreditado: '20.00',
          fechaAcreditacion: diaArgentina(),
        },
      ],
      [
        `/movimientos-cuenta/${ids.subido}/rechazar`,
        { version: 0, motivo: 'x' },
      ],
      [`/cuentas-cliente/${ids.cuenta}/pagos-manuales`, {}],
      [`/cuentas-cliente/${ids.cuenta}/devoluciones`, {}],
    ];
    const obtenido: Record<string, number> = {};
    for (const p of EXTERNOS) {
      obtenido[`${p} PUT cuenta`] = (
        await api.configurar(ids.obra, 'ARS', { version: 0 }, s[p])
      ).status;
      for (const [ruta, cuerpo] of escrituras)
        obtenido[`${p} ${ruta}`] = (await api.post(ruta, cuerpo, s[p])).status;
    }
    for (const [ruta, cuerpo] of escrituras.slice(2, 7))
      obtenido[`lectura ${ruta}`] = (
        await api.post(ruta, cuerpo, s.lectura)
      ).status;
    expect(obtenido).toEqual(
      Object.fromEntries(Object.keys(obtenido).map((k) => [k, 403])),
    );

    // El cliente de otra obra no la encuentra.
    for (const [ruta, cuerpo] of escrituras.slice(2, 7))
      expect((await api.post(ruta, cuerpo, s.otro)).status, ruta).toBe(404);

    // Lo que no cambió de estado sigue igual.
    expect(await api.estadoGasto(ids.pendiente)).toBe('PENDIENTE_ACEPTACION');
    expect(
      (
        await ctx.prisma.movimientoCuentaCliente.findUniqueOrThrow({
          where: { id: ids.subido },
        })
      ).estado,
    ).toBe('SUBIDO');
  });

  it('el contacto Completo acepta, aprueba y paga a su nombre, y las respuestas no traen datos internos (plan §6.9, Const. II)', async () => {
    const r = await api.aceptarGasto(ids.pendiente, s.completo);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    sinInternos(r.body, 'aceptar');
    const a = await api.aprobarSolicitud(ids.porAprobar, s.completo);
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    sinInternos(a.body, 'aprobar');
    const p = await api.pagar(ids.cuenta, ids.obra, s.completo, {
      monto: '5.00',
    });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    sinInternos(p.body, 'pagar');
    const fila = (await api.auditoria(ids.pendiente)).find(
      (x) => x.accion === 'GASTOS_CLIENTE_GASTO_ACEPTADO',
    );
    expect(fila?.usuarioId).toBe(s.completo.usuarioId);
  });

  it('el cliente y sus contactos no ven pedidos, tareas, contratistas, la compra ni ids de usuarios internos (Const. II)', async () => {
    for (const p of CLIENTES) {
      const v = await api.vista(ids.obra, s[p]);
      expect(v.status).toBe(200);
      sinInternos(v.body, p);
      // Sí ve el gasto de la compra: proveedor, materiales y monto.
      expect(
        (v.body as Vista).gastos.find((g) => g.id === ids.gastoCompra),
      ).toMatchObject({
        origen: 'COMPRA_MATERIAL',
        proveedor: 'Pinturería Centro',
        monto: '50000.00',
        concepto: expect.stringMatching(/^Materiales: /),
      });
      // Y todos los estados, con motivo.
      expect(
        (v.body as Vista).gastos.find((g) => g.id === ids.rechazado),
      ).toMatchObject({ estado: 'RECHAZADO', motivo: 'No' });
    }
  });

  it('cada acción deja su fila de auditoría con entidad, obra e IP (Const. IV)', async () => {
    const filas = await ctx.prisma.registroAuditoria.findMany({
      where: { obraId: ids.obra, accion: { startsWith: 'GASTOS_CLIENTE_' } },
    });
    const de = (accion: string, entidadId: string) =>
      filas.filter((f) => f.accion === accion && f.entidadId === entidadId);
    const esperado: [string, string, string][] = [
      ['GASTOS_CLIENTE_CUENTA_CONFIGURADA', 'cuenta-cliente', ids.cuenta],
      ['GASTOS_CLIENTE_GASTO_CARGADO', 'gasto-cliente', ids.gasto],
      ['GASTOS_CLIENTE_GASTO_CARGADO', 'gasto-cliente', ids.gastoCompra],
      ['GASTOS_CLIENTE_GASTO_ACEPTADO', 'gasto-cliente', ids.aceptado],
      ['GASTOS_CLIENTE_GASTO_RECHAZADO', 'gasto-cliente', ids.rechazado],
      [
        'GASTOS_CLIENTE_SOLICITUD_ENVIADA',
        'solicitud-gasto-cliente',
        ids.aprobada,
      ],
      [
        'GASTOS_CLIENTE_SOLICITUD_APROBADA',
        'solicitud-gasto-cliente',
        ids.aprobada,
      ],
      [
        'GASTOS_CLIENTE_SOLICITUD_RECHAZADA',
        'solicitud-gasto-cliente',
        ids.rechazada,
      ],
      [
        'GASTOS_CLIENTE_COMPROBANTE_SUBIDO',
        'movimiento-cuenta-cliente',
        ids.movimiento,
      ],
      [
        'GASTOS_CLIENTE_PAGO_VALIDADO',
        'movimiento-cuenta-cliente',
        ids.movimiento,
      ],
      [
        'GASTOS_CLIENTE_COMPROBANTE_RECHAZADO',
        'movimiento-cuenta-cliente',
        ids.rechazadoMov,
      ],
      ['GASTOS_CLIENTE_PAGO_MANUAL', 'movimiento-cuenta-cliente', ids.manual],
      [
        'GASTOS_CLIENTE_DEVOLUCION',
        'movimiento-cuenta-cliente',
        ids.devolucion,
      ],
    ];
    for (const [accion, entidad, entidadId] of esperado) {
      const f = de(accion, entidadId);
      expect(f, `${accion} ${entidadId}`).toHaveLength(1);
      expect(f[0]).toMatchObject({
        entidad,
        obraId: ids.obra,
        ip: expect.any(String),
      });
    }
  });
});
