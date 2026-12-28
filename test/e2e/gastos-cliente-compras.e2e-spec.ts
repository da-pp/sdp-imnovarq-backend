// Spec 012, T005: compras de materiales que paga el cliente (CA-2.4, regla 2,
// N-052). Reemplaza al bloque de materiales-compras.e2e-spec.ts que espiaba el
// puerto nulo: sin cuenta en esa moneda, la compra da 422 y no se registra;
// bajo el umbral entra sola como gasto Cargado de origen compra, en la misma
// transacción; sobre el umbral exige una solicitud aprobada, que se usa una
// sola vez; el gasto muestra el comprobante vigente de la compra.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import {
  apiGastosCliente,
  claves,
  type Vista,
} from './apoyo/gastos-cliente.js';
import { PDF } from './apoyo/legajos.js';
import { apiMateriales } from './apoyo/materiales.js';
import { eventosOutbox } from './apoyo/presupuestos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Gastos del cliente: compras de la 009 que paga el cliente (CA-2.4)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiGastosCliente>;
  let mat: ReturnType<typeof apiMateriales>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiGastosCliente(ctx, arq, adm);
    mat = apiMateriales(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  /** Obra con dos pedidos aprobados (Látex y Rodillos). */
  async function obraConAprobados() {
    const o = await mat.obraConPedidos();
    for (const id of o.pedidoIds) await mat.aprobar(id);
    return o;
  }

  type Obra = Awaited<ReturnType<typeof obraConAprobados>>;

  const compra = (o: Obra, extra: object = {}) =>
    mat.registrarCompra(o.obra.id, {
      pedidoIds: o.pedidoIds,
      proveedor: 'Pinturería Centro',
      monto: '50000.00',
      moneda: 'ARS',
      paga: 'CLIENTE',
      entrega: mat.entrega(o.contratista.usuarioId),
      ...extra,
    });

  const compras = (obraId: string) =>
    ctx.prisma.compraMaterial.count({ where: { obraId } });

  const comprobanteCompra = (obraId: string, contenido: Buffer, pdf: boolean) =>
    mat.subirArchivo(
      'compra-comprobante',
      obraId,
      arq,
      contenido,
      pdf ? 'ticket.pdf' : 'ticket.jpg',
      pdf ? 'application/pdf' : 'image/jpeg',
    );

  it('sin cuenta del cliente en esa moneda: 422 CUENTA_CLIENTE_SIN_CONFIGURAR y la compra no se registra (H1)', async () => {
    const o = await obraConAprobados();
    esProblema(await compra(o), 422, 'CUENTA_CLIENTE_SIN_CONFIGURAR');
    expect(await compras(o.obra.id)).toBe(0);
    for (const id of o.pedidoIds)
      expect(
        (
          await ctx.prisma.pedidoMaterialTarea.findUniqueOrThrow({
            where: { id },
          })
        ).estado,
      ).toBe('APROBADO');
    // Si paga el estudio, no hace falta cuenta.
    expect((await compra(o, { paga: 'ESTUDIO' })).status).toBe(201);
  }, 40_000);

  it('bajo el umbral, la compra crea el gasto Cargado de origen compra, sin "a nombre de" y con los materiales; sigue saliendo la constancia (CA-2.4, H14, N-022)', async () => {
    const o = await obraConAprobados();
    const c = await api.cuenta(o.obra.id, 'ARS');
    const r = await compra(o);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const compraId = r.body.id as string;

    const g = await ctx.prisma.gastoCliente.findUniqueOrThrow({
      where: { compraId },
    });
    expect(g).toMatchObject({
      cuentaId: c.id,
      origen: 'COMPRA_MATERIAL',
      estado: 'CARGADO',
      aNombreDe: null,
      solicitudId: null,
      proveedor: 'Pinturería Centro',
      cargadoPor: arq.usuarioId,
    });
    expect(g.monto.toFixed(2)).toBe('50000.00');
    expect(g.concepto).toMatch(/^Materiales: /);
    expect(g.concepto).toContain('Látex');
    expect(g.concepto).toContain('Rodillos');
    expect(g.concepto.length).toBeLessThanOrEqual(200);

    const v = (await api.vista(o.obra.id, o.cliente)).body as Vista;
    expect(v.gastos.find((x) => x.id === g.id)).toMatchObject({
      origen: 'COMPRA_MATERIAL',
      monto: '50000.00',
      aNombreDe: null,
      estado: 'CARGADO',
      tieneTicket: false,
    });
    expect(v.cuentas[0].resumen).toMatchObject({
      gastado: '50000.00',
      saldo: '-50000.00',
    });
    // El cliente no ve la compra por dentro (Const. II).
    expect(claves(v).has('compraId')).toBe(false);
    expect(JSON.stringify(v)).not.toContain(compraId);

    expect(
      (await api.auditoria(g.id)).find(
        (x) => x.accion === 'GASTOS_CLIENTE_GASTO_CARGADO',
      ),
    ).toMatchObject({ obraId: o.obra.id, usuarioId: arq.usuarioId });
    // La constancia de la 009 sigue saliendo.
    await expect
      .poll(async () =>
        (await eventosOutbox(ctx, 'materiales.compra-cliente-registrada')).some(
          (e) => e.compraId === compraId,
        ),
      )
      .toBe(true);
  }, 40_000);

  it('el ticket del gasto es el comprobante vigente de la compra: al cambiarlo, cambia (H14, 009 H7)', async () => {
    const o = await obraConAprobados();
    await api.cuenta(o.obra.id, 'ARS');
    const pdf = await comprobanteCompra(o.obra.id, PDF, true);
    const r = await compra(o, { comprobanteId: pdf });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const g = await ctx.prisma.gastoCliente.findUniqueOrThrow({
      where: { compraId: r.body.id },
    });
    const ruta = `/gastos-cliente/${g.id}/ticket`;
    const antes = await api.descargar(ruta, o.cliente);
    expect(antes.status).toBe(200);
    expect(antes.headers['content-type']).toMatch(/^application\/pdf/);

    const jpg = await comprobanteCompra(o.obra.id, await api.jpeg(), false);
    const version = (
      await ctx.prisma.compraMaterial.findUniqueOrThrow({
        where: { id: r.body.id },
      })
    ).version;
    const cambio = await mat.put(
      `/materiales/compras/${r.body.id}/comprobante`,
      {
        version,
        comprobanteId: jpg,
      },
    );
    expect(cambio.status, JSON.stringify(cambio.body)).toBe(200);
    const despues = await api.descargar(ruta, o.cliente);
    expect(despues.status).toBe(200);
    expect(despues.headers['content-type']).toMatch(/^image\/jpeg/);
  }, 40_000);

  it('sobre el umbral sin solicitud: 409 APROBACION_PREVIA_REQUERIDA y ninguna compra; con una aprobada, 201 y gasto vinculado (CA-2.4, CA-3.1, regla 2)', async () => {
    const o = await obraConAprobados();
    const c = await api.cuenta(o.obra.id, 'ARS');
    const sobre = await compra(o, { monto: '150000.00' });
    esProblema(sobre, 409, 'APROBACION_PREVIA_REQUERIDA');
    expect(sobre.body.detalle).toEqual({ umbral: '100000.00', moneda: 'ARS' });
    expect(await compras(o.obra.id)).toBe(0);

    const solicitudId = await api.solicitudAprobada(c.id, o.cliente, {
      concepto: 'Pintura de toda la casa',
      montoEstimado: '140000.00',
    });
    const r = await compra(o, { monto: '150000.00', solicitudId });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const g = await ctx.prisma.gastoCliente.findUniqueOrThrow({
      where: { compraId: r.body.id },
    });
    expect(g).toMatchObject({
      solicitudId,
      origen: 'COMPRA_MATERIAL',
      estado: 'CARGADO',
    });
    const v = (await api.vista(o.obra.id, o.cliente)).body as Vista;
    expect(v.gastos.find((x) => x.id === g.id)).toMatchObject({
      monto: '150000.00',
      montoEstimado: '140000.00',
    });
    expect(v.solicitudes.find((x) => x.id === solicitudId)?.gastoId).toBe(g.id);
  }, 40_000);

  it('solicitud usada, rechazada, por aprobar o de otra moneda: 422 SOLICITUD_GASTO_INVALIDA y ninguna compra (CA-2.4)', async () => {
    const o = await obraConAprobados();
    const c = await api.cuenta(o.obra.id, 'ARS');
    const usd = await api.cuenta(o.obra.id, 'USD');
    const usada = await api.solicitudAprobada(c.id, o.cliente, {
      montoEstimado: '150000.00',
    });
    const t = await api.subirTicket(o.obra.id);
    await api.gasto(c.id, o.obra.id, {
      monto: '150000.00',
      solicitudId: usada,
      ticketId: t,
    });
    const rechazada = await api.solicitud(c.id);
    expect(
      (await api.rechazarSolicitud(rechazada.id, 'No', o.cliente)).status,
    ).toBe(200);
    const porAprobar = await api.solicitud(c.id);
    const deUsd = await api.solicitudAprobada(usd.id, o.cliente, {
      montoEstimado: '500.00',
    });
    for (const solicitudId of [
      usada,
      rechazada.id,
      porAprobar.id,
      deUsd,
      randomUUID(),
    ])
      esProblema(
        await compra(o, { monto: '150000.00', solicitudId }),
        422,
        'SOLICITUD_GASTO_INVALIDA',
      );
    expect(await compras(o.obra.id)).toBe(0);
  }, 40_000);

  it('con "paga el estudio" no se acepta una solicitud: 400 (plan §6.6)', async () => {
    const o = await obraConAprobados();
    const c = await api.cuenta(o.obra.id, 'ARS');
    const solicitudId = await api.solicitudAprobada(c.id, o.cliente);
    esProblema(
      await compra(o, { paga: 'ESTUDIO', solicitudId }),
      400,
      'VALIDACION',
    );
  }, 40_000);

  it('dos compras simultáneas con la misma solicitud: una sola se registra (plan §10)', async () => {
    const o = await obraConAprobados();
    const c = await api.cuenta(o.obra.id, 'ARS');
    const solicitudId = await api.solicitudAprobada(c.id, o.cliente, {
      montoEstimado: '150000.00',
    });
    const rs = await Promise.all(
      o.pedidoIds.map((id) =>
        compra(o, { pedidoIds: [id], monto: '150000.00', solicitudId }),
      ),
    );
    expect(rs.map((x) => x.status).sort((a, b) => a - b)).toEqual([201, 422]);
    expect(await compras(o.obra.id)).toBe(1);
    expect(
      await ctx.prisma.gastoCliente.count({ where: { solicitudId } }),
    ).toBe(1);
  }, 40_000);

  it('una compra y un gasto manual simultáneos con la misma solicitud: uno solo la usa y el otro recibe 422 SOLICITUD_GASTO_INVALIDA (plan §10, T019)', async () => {
    const o = await obraConAprobados();
    const c = await api.cuenta(o.obra.id, 'ARS');
    const solicitudId = await api.solicitudAprobada(c.id, o.cliente, {
      montoEstimado: '150000.00',
    });
    const ticketId = await api.subirTicket(o.obra.id);
    const [deCompra, manual] = await Promise.all([
      compra(o, { monto: '150000.00', solicitudId }),
      api.cargarGasto(c.id, o.obra.id, {
        monto: '150000.00',
        solicitudId,
        ticketId,
      }),
    ]);
    const estados = [deCompra.status, manual.status];
    expect(
      [...estados].sort((a, b) => a - b),
      JSON.stringify([deCompra.body, manual.body]),
    ).toEqual([201, 422]);
    esProblema(
      deCompra.status === 201 ? manual : deCompra,
      422,
      'SOLICITUD_GASTO_INVALIDA',
    );
    expect(
      await ctx.prisma.gastoCliente.count({ where: { solicitudId } }),
    ).toBe(1);
    // La compra que perdió no se registra; los pedidos siguen aprobados.
    expect(await compras(o.obra.id)).toBe(deCompra.status === 201 ? 1 : 0);
    const g = await ctx.prisma.gastoCliente.findFirstOrThrow({
      where: { solicitudId },
    });
    expect(g.origen).toBe(
      deCompra.status === 201 ? 'COMPRA_MATERIAL' : 'MANUAL',
    );
  }, 40_000);
});
