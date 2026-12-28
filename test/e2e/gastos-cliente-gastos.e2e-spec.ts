// Spec 012, T004: gastos del cliente (RF-2, RF-6, regla 1). La Arquitecta
// carga con ticket (foto sin EXIF o PDF) y el gasto suma al saldo; sin ticket
// queda Pendiente de aceptación hasta que el cliente lo acepta o lo rechaza
// con motivo (final); solo con la obra Pendiente de inicio, En curso o
// Suspendida; cargas simultáneas imputan exacto; la compra directa del
// cliente (009) no toca la cuenta.
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { ArchivosService } from '../../src/modules/archivos/archivos.service.js';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import {
  apiGastosCliente,
  ENTIDAD_COMPROBANTE,
  ENTIDAD_TICKET,
  type Vista,
} from './apoyo/gastos-cliente.js';
import { archivoDePrueba, diaArgentina, PDF } from './apoyo/legajos.js';
import { apiMateriales } from './apoyo/materiales.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

/** JPEG con EXIF (marca, modelo y ubicación) para ver que se limpia. */
const jpegConExif = () =>
  sharp({
    create: { width: 16, height: 16, channels: 3, background: '#808080' },
  })
    .withExif({
      IFD0: { Make: 'Telefono', Model: 'X' },
      IFD3: { GPSLatitudeRef: 'S', GPSLatitude: '34/1 35/1 0/1' },
    })
    .jpeg()
    .toBuffer();

describe('Gastos del cliente: gastos (RF-2)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiGastosCliente>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiGastosCliente(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  it('con ticket queda Cargado y suma al saldo; ticket sin EXIF en la carpeta del cliente; auditado e idempotente (CA-2.1, CA-2.2)', async () => {
    const o = await api.obraConCuenta();
    const ticketId = await api.subirTicket(o.obra.id, arq, {
      contenido: await jpegConExif(),
    });
    const id = randomUUID();
    const cuerpo = {
      id,
      concepto: 'Volquete 5 m³',
      proveedor: 'Volquetes del Sur',
      monto: '1500.5',
      fecha: diaArgentina(-1),
      aNombreDe: 'ESTUDIO',
      ticketId,
    };
    const ruta = `/cuentas-cliente/${o.cuentaId}/gastos`;
    const r = await api.post(ruta, cuerpo, arq);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.gasto).toMatchObject({
      id,
      origen: 'MANUAL',
      concepto: 'Volquete 5 m³',
      proveedor: 'Volquetes del Sur',
      monto: '1500.50',
      montoEstimado: null,
      fecha: diaArgentina(-1),
      aNombreDe: 'ESTUDIO',
      estado: 'CARGADO',
      tieneTicket: true,
      motivo: null,
      version: 0,
    });
    expect(r.body.resumen).toMatchObject({
      gastado: '1500.50',
      saldo: '-1500.50',
      sentido: 'EN_CONTRA',
      porAceptar: 0,
    });

    // Reintento: 200 con el mismo gasto; otro cuerpo con el mismo id: 409.
    const otra = await api.post(ruta, cuerpo, arq);
    expect(otra.status).toBe(200);
    expect(otra.body.gasto.id).toBe(id);
    esProblema(
      await api.post(ruta, { ...cuerpo, monto: '99.00' }, arq),
      409,
      'ID_EN_USO',
    );
    expect(
      await ctx.prisma.gastoCliente.count({ where: { cuentaId: o.cuentaId } }),
    ).toBe(1);

    const [a] = await api.auditoria(id);
    expect(a).toMatchObject({
      accion: 'GASTOS_CLIENTE_GASTO_CARGADO',
      entidad: 'gasto-cliente',
      usuarioId: arq.usuarioId,
      obraId: o.obra.id,
    });

    // El ticket guardado no tiene EXIF ni ubicación (CA-2.1, como la 007).
    const t = await api.descargar(`/gastos-cliente/${id}/ticket`, o.cliente);
    expect(t.status).toBe(200);
    expect(t.headers['content-type']).toMatch(/^image\/jpeg/);
    expect((await sharp(t.body as Buffer).metadata()).exif).toBeUndefined();

    // Ticket y comprobante van en la carpeta del cliente (H12).
    const archivos = ctx.app.get(ArchivosService, { strict: false });
    for (const entidad of [ENTIDAD_TICKET, ENTIDAD_COMPROBANTE])
      expect(await archivos.carpetaDe(entidad, o.obra.id)).toBe(
        `cliente-${o.ficha.id}`,
      );

    // Por un gasto con ticket no hay email al cliente (H10).
    expect(
      api.emails(o.usuario.email, 'GASTO_CLIENTE_POR_ACEPTAR', 'gastoId', id),
    ).toEqual([]);
  });

  it('el ticket puede ser PDF (H12)', async () => {
    const o = await api.obraConCuenta();
    const ticketId = await api.subirTicket(o.obra.id, arq, { pdf: true });
    const g = await api.gasto(o.cuentaId, o.obra.id, { ticketId });
    const t = await api.descargar(`/gastos-cliente/${g.id}/ticket`, adm);
    expect(t.status).toBe(200);
    expect(t.headers['content-type']).toMatch(/^application\/pdf/);
  });

  it('ticket ajeno, de otra obra, de otra entidad, inexistente o ya usado: 422; forma inválida: 400 (CA-2.1)', async () => {
    const o = await api.obraConCuenta();
    const ajeno = await archivoDePrueba(ctx, {
      entidad: ENTIDAD_TICKET,
      entidadId: o.obra.id,
      subidoPorId: adm.usuarioId,
    });
    const otra = await api.obraConCuenta();
    const deOtra = await api.subirTicket(otra.obra.id);
    const comprobante = await api.subirComprobante(o.obra.id, o.cliente);
    for (const ticketId of [ajeno.id, deOtra, comprobante, randomUUID()])
      esProblema(
        await api.cargarGasto(o.cuentaId, o.obra.id, { ticketId }),
        422,
        'COMPROBANTE_INVALIDO',
      );
    const usado = await api.subirTicket(o.obra.id);
    await api.gasto(o.cuentaId, o.obra.id, { ticketId: usado });
    esProblema(
      await api.cargarGasto(o.cuentaId, o.obra.id, { ticketId: usado }),
      422,
      'COMPROBANTE_INVALIDO',
    );

    const ticketId = await api.subirTicket(o.obra.id);
    for (const extra of [
      { monto: '0' },
      { monto: '1.234' },
      { fecha: diaArgentina(1) },
      { aNombreDe: 'OTRO' },
      { concepto: '' },
      { proveedor: '' },
      { moneda: 'USD' },
    ])
      esProblema(
        await api.cargarGasto(o.cuentaId, o.obra.id, {
          ticketId,
          ...(extra as object),
        }),
        400,
        'VALIDACION',
      );
    // Sin "a nombre de" (obligatorio en el gasto manual).
    esProblema(
      await api.post(
        `/cuentas-cliente/${o.cuentaId}/gastos`,
        {
          id: randomUUID(),
          concepto: 'x',
          proveedor: 'x',
          monto: '1.00',
          fecha: diaArgentina(),
          ticketId,
        },
        arq,
      ),
      400,
      'VALIDACION',
    );
    // Cuenta inexistente.
    esProblema(
      await api.cargarGasto(randomUUID(), o.obra.id, { ticketId }),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('sin ticket queda Pendiente de aceptación y no suma; el cliente lo acepta y suma; aceptar dos veces 409 (CA-2.3, regla 1)', async () => {
    const o = await api.obraConCuenta();
    const r = await api.cargarGasto(o.cuentaId, o.obra.id, {
      monto: '700.00',
      sinTicket: true,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const g = r.body.gasto;
    expect(g).toMatchObject({
      estado: 'PENDIENTE_ACEPTACION',
      tieneTicket: false,
    });
    expect(r.body.resumen).toMatchObject({
      gastado: '0.00',
      saldo: '0.00',
      porAceptar: 1,
    });
    const aviso = await api.esperarEmail(
      o.usuario.email,
      'GASTO_CLIENTE_POR_ACEPTAR',
      'gastoId',
      g.id,
    );
    expect(aviso.datos).toMatchObject({
      obraId: o.obra.id,
      monto: '700.00',
      moneda: 'ARS',
    });

    // Un gasto pendiente no tiene ticket que descargar.
    esProblema(
      await api.get(`/gastos-cliente/${g.id}/ticket`, arq),
      404,
      'NO_ENCONTRADO',
    );

    const a = await api.aceptarGasto(g.id, o.cliente);
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body.gasto).toMatchObject({
      id: g.id,
      estado: 'ACEPTADO',
      aceptadoEn: expect.any(String),
    });
    expect(a.body.resumen).toMatchObject({
      gastado: '700.00',
      saldo: '-700.00',
      porAceptar: 0,
    });
    const audit = (await api.auditoria(g.id)).find(
      (x) => x.accion === 'GASTOS_CLIENTE_GASTO_ACEPTADO',
    );
    expect(audit).toMatchObject({
      usuarioId: o.usuario.id,
      obraId: o.obra.id,
      ip: expect.any(String),
    });
    const resp = await api.esperarEmail(
      arq.email,
      'RESPUESTA_GASTO_CLIENTE',
      'id',
      g.id,
    );
    expect(resp.datos).toMatchObject({ tipo: 'GASTO' });

    // Aceptar de nuevo: con la versión vieja o con la nueva, 409.
    esProblema(
      await api.aceptarGasto(g.id, o.cliente, 0),
      409,
      'GASTO_MODIFICADO',
    );
    esProblema(
      await api.aceptarGasto(g.id, o.cliente),
      409,
      'TRANSICION_INVALIDA',
    );
    // Uno con ticket no se acepta: ya está Cargado.
    const conTicket = await api.gasto(o.cuentaId, o.obra.id);
    esProblema(
      await api.aceptarGasto(conTicket.id, o.cliente),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('el cliente rechaza con motivo: Rechazado, final y sin sumar; sin motivo 400; email a la Arquitecta (CA-2.5)', async () => {
    const o = await api.obraConCuenta();
    const g = await api.gasto(o.cuentaId, o.obra.id, {
      monto: '300.00',
      sinTicket: true,
    });
    esProblema(
      await api.rechazarGasto(g.id, undefined, o.cliente),
      400,
      'VALIDACION',
    );
    esProblema(
      await api.rechazarGasto(g.id, '   ', o.cliente),
      400,
      'VALIDACION',
    );
    const r = await api.rechazarGasto(g.id, 'No lo pedí', o.cliente);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.gasto).toMatchObject({
      estado: 'RECHAZADO',
      motivo: 'No lo pedí',
      rechazadoEn: expect.any(String),
    });
    expect(r.body.resumen).toMatchObject({
      gastado: '0.00',
      saldo: '0.00',
      porAceptar: 0,
    });
    const aviso = await api.esperarEmail(
      arq.email,
      'RESPUESTA_GASTO_CLIENTE',
      'id',
      g.id,
    );
    expect(aviso.datos).toMatchObject({ tipo: 'GASTO', motivo: 'No lo pedí' });
    expect((await api.auditoria(g.id)).map((x) => x.accion)).toContain(
      'GASTOS_CLIENTE_GASTO_RECHAZADO',
    );

    // Final: no se acepta ni se rechaza de nuevo.
    esProblema(
      await api.aceptarGasto(g.id, o.cliente),
      409,
      'TRANSICION_INVALIDA',
    );
    esProblema(
      await api.rechazarGasto(g.id, 'otra vez', o.cliente),
      409,
      'TRANSICION_INVALIDA',
    );
    // Un pago posterior no lo paga.
    await api.acreditar(o.cuentaId, o.obra.id, o.cliente, '1000.00');
    expect(await api.estadoGasto(g.id)).toBe('RECHAZADO');
  });

  it('solo la Arquitecta carga y sube tickets: Administración, cliente y perfiles externos 403; el cliente de otra obra 404 al decidir (H6)', async () => {
    const o = await api.obraConCuenta();
    const ticketId = await api.subirTicket(o.obra.id);
    for (const s of [
      adm,
      o.cliente,
      await sesionComo(ctx, 'DISENADOR'),
      await sesionComo(ctx, 'CONTRATISTA'),
    ])
      expect(
        (await api.cargarGasto(o.cuentaId, o.obra.id, { ticketId }, s)).status,
      ).toBe(403);
    await expect(api.subirTicket(o.obra.id, adm)).rejects.toThrow(/403/);
    await expect(api.subirTicket(o.obra.id, o.cliente)).rejects.toThrow(/403/);

    const g = await api.gasto(o.cuentaId, o.obra.id, { sinTicket: true });
    const otro = await api.obraConCliente();
    esProblema(
      await api.aceptarGasto(g.id, otro.cliente),
      404,
      'NO_ENCONTRADO',
    );
    // La Arquitecta no decide por el cliente (Const. III).
    expect((await api.aceptarGasto(g.id, arq)).status).toBe(403);
    esProblema(
      await api.aceptarGasto(randomUUID(), o.cliente, 0),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('con la obra cancelada, finalizada, en garantía o cerrada no se carga, no se sube ticket ni se acepta; suspendida sí (H11)', async () => {
    const o = await api.obraConCuenta();
    const ticketId = await api.subirTicket(o.obra.id);
    const pendiente = await api.gasto(o.cuentaId, o.obra.id, {
      sinTicket: true,
    });
    for (const estado of [
      'CANCELADA',
      'FINALIZADA',
      'EN_GARANTIA',
      'CERRADA',
    ] as const) {
      await api.forzarEstado(o.obra.id, estado);
      esProblema(
        await api.cargarGasto(o.cuentaId, o.obra.id, { ticketId }),
        409,
        'TRANSICION_INVALIDA',
      );
      esProblema(
        await api.aceptarGasto(pendiente.id, o.cliente),
        409,
        'TRANSICION_INVALIDA',
      );
      await expect(api.subirTicket(o.obra.id)).rejects.toThrow(/409/);
    }
    await api.forzarEstado(o.obra.id, 'SUSPENDIDA');
    expect(
      (await api.cargarGasto(o.cuentaId, o.obra.id, { ticketId })).status,
    ).toBe(201);
    expect((await api.aceptarGasto(pendiente.id, o.cliente)).status).toBe(200);
  });

  it('cargas simultáneas: en cuenta corriente suman exacto; en un fondo de 1.000 solo se paga el primero de dos gastos de 600 (H5, plan §10)', async () => {
    const cc = await api.obraConCuenta();
    const [t1, t2] = await Promise.all([
      api.subirTicket(cc.obra.id),
      api.subirTicket(cc.obra.id),
    ]);
    const rs = await Promise.all([
      api.cargarGasto(cc.cuentaId, cc.obra.id, {
        monto: '600.00',
        ticketId: t1,
      }),
      api.cargarGasto(cc.cuentaId, cc.obra.id, {
        monto: '400.10',
        ticketId: t2,
      }),
    ]);
    expect(rs.map((x) => x.status)).toEqual([201, 201]);
    expect(await api.resumen(cc.obra.id)).toMatchObject({
      gastado: '1000.10',
      saldo: '-1000.10',
    });

    const f = await api.obraConCuenta({ modalidad: 'FONDO_ANTICIPADO' });
    const manual = await api.pagoManual(f.cuentaId, f.obra.id, {
      monto: '1000.00',
    });
    expect(manual.status, JSON.stringify(manual.body)).toBe(201);
    const [f1, f2] = await Promise.all([
      api.subirTicket(f.obra.id),
      api.subirTicket(f.obra.id),
    ]);
    const gs = await Promise.all([
      api.cargarGasto(f.cuentaId, f.obra.id, {
        monto: '600.00',
        ticketId: f1,
      }),
      api.cargarGasto(f.cuentaId, f.obra.id, {
        monto: '600.00',
        ticketId: f2,
      }),
    ]);
    expect(gs.map((x) => x.status)).toEqual([201, 201]);
    const estados = await Promise.all(
      gs.map((x) => api.estadoGasto(x.body.gasto.id)),
    );
    expect(estados.sort()).toEqual(['CARGADO', 'PAGADO']);
    expect(await api.resumen(f.obra.id)).toMatchObject({
      acreditado: '1000.00',
      gastado: '1200.00',
      saldo: '-200.00',
      sentido: 'EN_CONTRA',
    });
  });

  it('la compra directa del cliente (009) crea la entrega y no toca la cuenta (CA-6.1)', async () => {
    const mat = apiMateriales(ctx, arq, adm);
    const o = await mat.obraConPedidos();
    const c = await api.cuenta(o.obra.id, 'ARS');
    const facturaId = await mat.subirArchivo(
      'compra-directa-factura',
      o.obra.id,
      o.cliente,
      PDF,
      'factura.pdf',
      'application/pdf',
    );
    const r = await mat.post(
      `/obras/${o.obra.id}/compras-directas`,
      {
        id: randomUUID(),
        proveedor: 'Sanitarios Norte',
        descripcion: 'Inodoro y bidet',
        fecha: '2027-01-05',
        desde: '14:00',
        hasta: '16:00',
        facturaId,
      },
      o.cliente,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(
      await ctx.prisma.gastoCliente.count({ where: { cuentaId: c.id } }),
    ).toBe(0);
    const v = (await api.vista(o.obra.id, o.cliente)).body as Vista;
    expect(v.gastos).toEqual([]);
    expect(v.cuentas[0].resumen).toMatchObject({
      gastado: '0.00',
      saldo: '0.00',
    });
  }, 40_000);
});
