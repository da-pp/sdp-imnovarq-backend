// Spec 014, T006: pagos al proveedor y margen (RF-5, H9, H10, N-071, plan
// §6.5). Solo Administración registra (con comprobante, moneda libre y fecha
// no futura, en cualquier estado de la obra) y anula con motivo; ve lo pagado
// y lo cobrado sin costo ni margen (CA-5.1). La Arquitecta ve el margen real
// por moneda (cobrado − pagado vigente) junto al presupuestado (CA-5.2). El
// cliente y el Diseñador no ven pagos ni comprobantes.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiEncargos, claves, type PagoProveedor } from './apoyo/encargos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Encargos: pagos al proveedor y margen (RF-5)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiEncargos>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiEncargos(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  it('Administración registra un pago en USD con comprobante: 201 con el resumen, idempotente y auditado (CA-5.1)', async () => {
    // Total 3.500 USD; anticipo del 50 % cobrado.
    const e = await api.encargoPrincipal({ moneda: 'USD' });
    const comprobanteId = await api.comprobantePagoId(e.encargo.id);
    const cuerpo = api.cuerpoPago({ monto: '400.00', moneda: 'USD' });
    const r = await api.post(
      `/encargos/${e.encargo.id}/pagos-proveedor`,
      { ...cuerpo, comprobanteId },
      adm,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.pago).toMatchObject({
      id: cuerpo.id,
      monto: '400.00',
      moneda: 'USD',
      fecha: cuerpo.fecha,
      medio: 'TRANSFERENCIA',
      notas: cuerpo.notas,
      estado: 'REGISTRADO',
      motivoAnulacion: null,
      version: 0,
    } satisfies Partial<PagoProveedor>);
    expect(r.body.resumen).toEqual({
      cobrado: [{ moneda: 'USD', monto: '1750.00' }],
      pagado: [{ moneda: 'USD', monto: '400.00' }],
    });
    const otra = await api.post(
      `/encargos/${e.encargo.id}/pagos-proveedor`,
      { ...cuerpo, comprobanteId },
      adm,
    );
    expect(otra.status).toBe(200);
    esProblema(
      await api.post(
        `/encargos/${e.encargo.id}/pagos-proveedor`,
        { ...cuerpo, monto: '401.00', comprobanteId },
        adm,
      ),
      409,
      'ID_EN_USO',
    );
    expect(
      await ctx.prisma.pagoProveedor.count({
        where: { encargoId: e.encargo.id },
      }),
    ).toBe(1);
    expect((await api.auditoria(cuerpo.id))[0]).toMatchObject({
      accion: 'ENCARGO_PAGO_PROVEEDOR',
      entidad: 'pago-proveedor',
      usuarioId: adm.usuarioId,
      obraId: e.obra.id,
      ip: expect.any(String),
    });
  });

  it('fecha futura 400; sin proveedor 409 ENCARGO_SIN_PROVEEDOR; comprobante de otro encargo 422; la Arquitecta no registra (403) (H9)', async () => {
    const e = await api.encargoPrincipal();
    esProblema(
      await api.registrarPago(e.encargo.id, { fecha: api.hoy(1) }),
      400,
      'VALIDACION',
    );
    esProblema(
      await api.registrarPago(e.encargo.id, { monto: '0.00' }),
      400,
      'VALIDACION',
    );
    const otro = await api.encargoPrincipal();
    const ajeno = await api.comprobantePagoId(otro.encargo.id);
    esProblema(
      await api.registrarPago(e.encargo.id, { comprobanteId: ajeno }),
      422,
      'ARCHIVO_INVALIDO',
    );
    const propio = await api.comprobantePagoId(e.encargo.id);
    expect(
      (await api.registrarPago(e.encargo.id, { comprobanteId: propio }, arq))
        .status,
    ).toBe(403);
    expect((await api.subirComprobantePago(e.encargo.id, arq)).res.status).toBe(
      403,
    );

    const sin = await api.encargoPrincipal({ proveedorId: null });
    esProblema(
      await api.registrarPago(sin.encargo.id),
      409,
      'ENCARGO_SIN_PROVEEDOR',
    );
  });

  it('se registra en cualquier estado de la obra, también Cancelada (la plata salió, H9)', async () => {
    const e = await api.encargoPrincipal();
    await api.forzarEstado(e.obra.id, 'CANCELADA');
    const r = await api.registrarPago(e.encargo.id);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  });

  it('anular con motivo: deja de sumar; sin motivo 400; otra vez 409; versión vieja 409; auditado (CA-5.1)', async () => {
    const e = await api.encargoPrincipal({ moneda: 'USD' });
    const p = await api.pagoProveedor(e.encargo.id, { monto: '300.00' });
    esProblema(await api.anularPago(p.id, undefined), 400, 'VALIDACION');
    esProblema(
      await api.anularPago(p.id, 'Cargado dos veces', adm, p.version + 4),
      409,
      'PAGO_PROVEEDOR_MODIFICADO',
    );
    expect((await api.anularPago(p.id, 'Cargado dos veces', arq)).status).toBe(
      403,
    );
    const r = await api.anularPago(p.id, 'Cargado dos veces');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      id: p.id,
      estado: 'ANULADO',
      motivoAnulacion: 'Cargado dos veces',
    });
    const fila = await ctx.prisma.pagoProveedor.findUniqueOrThrow({
      where: { id: p.id },
    });
    expect(fila).toMatchObject({ anuladoPor: adm.usuarioId });
    expect(fila.anuladoEn).toBeInstanceOf(Date);
    esProblema(
      await api.anularPago(p.id, 'otra vez'),
      409,
      'TRANSICION_INVALIDA',
    );
    expect((await api.auditoria(p.id)).map((x) => x.accion)).toContain(
      'ENCARGO_PAGO_PROVEEDOR_ANULADO',
    );
    const v = await api.vista(e.encargo.id, adm);
    expect(v.pagado ?? []).toEqual([]);
    expect(v.pagosProveedor?.map((x) => [x.id, x.estado])).toEqual([
      [p.id, 'ANULADO'],
    ]);
  });

  it('dos anulaciones simultáneas: una sola gana (riesgo §10)', async () => {
    const e = await api.encargoPrincipal();
    const p = await api.pagoProveedor(e.encargo.id);
    const [a, b] = await Promise.all([
      api.anularPago(p.id, 'Uno', adm, p.version),
      api.anularPago(p.id, 'Otro', adm, p.version),
    ]);
    expect([a.status, b.status].sort((x, y) => x - y)).toEqual([200, 409]);
  });

  it('la Arquitecta ve el margen real por moneda junto al presupuestado, exacto y sin anulados (CA-5.2, H10)', async () => {
    // Partidas: 3.500 de precio y 2.500 de costo; anticipo del 50 % = 1.750 USD.
    const e = await api.encargoPrincipal({ moneda: 'USD' });
    await api.pagoProveedor(e.encargo.id, { monto: '400.10', moneda: 'USD' });
    await api.pagoProveedor(e.encargo.id, { monto: '0.20', moneda: 'USD' });
    await api.pagoProveedor(e.encargo.id, { monto: '100.00', moneda: 'ARS' });
    const anulado = await api.pagoProveedor(e.encargo.id, {
      monto: '999.00',
      moneda: 'USD',
    });
    expect((await api.anularPago(anulado.id, 'Error de carga')).status).toBe(
      200,
    );
    const v = await api.vista(e.encargo.id, arq);
    expect(v.margen).toEqual({
      presupuestado: expect.objectContaining({
        precio: '3500.00',
        costo: '2500.00',
        monto: '1000.00',
        porcentaje: '28.57',
      }),
      real: [
        { moneda: 'ARS', cobrado: '0.00', pagado: '100.00', margen: '-100.00' },
        {
          moneda: 'USD',
          cobrado: '1750.00',
          pagado: '400.30',
          margen: '1349.70',
        },
      ],
    });
    expect(v.pagado).toEqual([
      { moneda: 'ARS', monto: '100.00' },
      { moneda: 'USD', monto: '400.30' },
    ]);
    expect(v.partidas.every((p) => typeof p.costo === 'string')).toBe(true);
  });

  it('Administración ve pagado, cobrado y los pagos, sin costo ni margen; los comprobantes solo para Arquitecta y Administración (CA-1.2, CA-5.1)', async () => {
    const e = await api.encargoPrincipal();
    const p = await api.pagoProveedor(e.encargo.id);
    const v = await api.vista(e.encargo.id, adm);
    expect(v.pagosProveedor?.map((x) => x.id)).toEqual([p.id]);
    expect(v.totales?.cobrado).toEqual([{ moneda: 'USD', monto: '1750.00' }]);
    expect(v.pagado).toEqual([{ moneda: 'USD', monto: '400.00' }]);
    expect(v.proveedor).toMatchObject({ id: e.encargo.proveedorId });
    const k = claves(v);
    for (const prohibida of ['costo', 'margen'])
      expect(k.has(prohibida), prohibida).toBe(false);
    expect(v.puedo).toMatchObject({ registrarPago: true, anularPago: true });
    expect((await api.vista(e.encargo.id, arq)).puedo).toMatchObject({
      registrarPago: false,
    });

    for (const s of [arq, adm])
      expect((await api.comprobantePago(p.id, s)).status).toBe(200);
    const dis = await sesionComo(ctx, 'DISENADOR');
    await ctx.prisma.obra.update({
      where: { id: e.obra.id },
      data: { disenadorId: dis.usuarioId, tieneDiseno: true },
    });
    for (const s of [e.cliente, dis]) {
      expect((await api.comprobantePago(p.id, s)).status).toBe(404);
      const k2 = claves(await api.vista(e.encargo.id, s));
      expect(k2.has('pagosProveedor')).toBe(false);
    }
    expect((await api.comprobantePago(randomUUID(), arq)).status).toBe(404);
  });
});
