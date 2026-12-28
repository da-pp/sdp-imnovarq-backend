// Spec 012, T005: aprobación previa por monto (RF-3, regla 2). Igual al umbral
// no exige; arriba sí (409 APROBACION_PREVIA_REQUERIDA); la Arquitecta envía
// la solicitud; el titular o un contacto Completo aprueba o rechaza con motivo
// (el Solo lectura no); una aprobada se usa una sola vez y el gasto puede
// tener un monto distinto del estimado (CA-3.2).
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiGastosCliente, type Vista } from './apoyo/gastos-cliente.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Gastos del cliente: solicitudes de aprobación (RF-3)', () => {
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

  it('el umbral es estricto: igual no exige, un centavo más da 409 con el umbral; por defecto en ARS y USD y ajustado por obra (CA-3.1, H3, regla 6)', async () => {
    const o = await api.obraConCuenta();
    const usd = await api.cuenta(o.obra.id, 'USD');

    expect(
      (await api.cargarGasto(o.cuentaId, o.obra.id, { monto: '100000.00' }))
        .status,
    ).toBe(201);
    const sobre = await api.cargarGasto(o.cuentaId, o.obra.id, {
      monto: '100000.01',
    });
    esProblema(sobre, 409, 'APROBACION_PREVIA_REQUERIDA');
    expect(sobre.body.detalle).toEqual({ umbral: '100000.00', moneda: 'ARS' });

    expect(
      (await api.cargarGasto(usd.id, o.obra.id, { monto: '100.00' })).status,
    ).toBe(201);
    const sobreUsd = await api.cargarGasto(usd.id, o.obra.id, {
      monto: '100.01',
    });
    esProblema(sobreUsd, 409, 'APROBACION_PREVIA_REQUERIDA');
    expect(sobreUsd.body.detalle).toEqual({ umbral: '100.00', moneda: 'USD' });

    // Sin ticket también: la aprobación previa va antes que la aceptación.
    esProblema(
      await api.cargarGasto(o.cuentaId, o.obra.id, {
        monto: '100000.01',
        sinTicket: true,
      }),
      409,
      'APROBACION_PREVIA_REQUERIDA',
    );

    // Umbral por obra.
    const propia = await api.obraConCuenta({ umbral: '5000.00' });
    expect(
      (
        await api.cargarGasto(propia.cuentaId, propia.obra.id, {
          monto: '5000.00',
        })
      ).status,
    ).toBe(201);
    const r = await api.cargarGasto(propia.cuentaId, propia.obra.id, {
      monto: '5000.01',
    });
    esProblema(r, 409, 'APROBACION_PREVIA_REQUERIDA');
    expect(r.body.detalle).toEqual({ umbral: '5000.00', moneda: 'ARS' });
  });

  it('la Arquitecta envía la solicitud: Por aprobar, email al titular, auditada e idempotente; se puede pedir bajo el umbral (CA-3.1, H3)', async () => {
    const o = await api.obraConCuenta();
    const id = randomUUID();
    const cuerpo = {
      id,
      concepto: 'Mesada de granito',
      montoEstimado: '120000',
      proveedor: 'Marmolería Oeste',
      nota: 'Gris mara, 2,40 m',
    };
    const ruta = `/cuentas-cliente/${o.cuentaId}/solicitudes`;
    const r = await api.post(ruta, cuerpo, arq);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.solicitud).toMatchObject({
      id,
      concepto: 'Mesada de granito',
      proveedor: 'Marmolería Oeste',
      montoEstimado: '120000.00',
      nota: 'Gris mara, 2,40 m',
      estado: 'POR_APROBAR',
      motivo: null,
      version: 0,
    });
    expect(r.body.resumen).toMatchObject({ porAprobar: 1, saldo: '0.00' });

    const otra = await api.post(ruta, cuerpo, arq);
    expect(otra.status).toBe(200);
    expect(otra.body.solicitud.id).toBe(id);
    esProblema(
      await api.post(ruta, { ...cuerpo, montoEstimado: '1.00' }, arq),
      409,
      'ID_EN_USO',
    );

    const aviso = await api.esperarEmail(
      o.usuario.email,
      'SOLICITUD_GASTO_CLIENTE',
      'solicitudId',
      id,
    );
    expect(aviso.datos).toMatchObject({
      obraId: o.obra.id,
      concepto: 'Mesada de granito',
      montoEstimado: '120000.00',
      moneda: 'ARS',
    });
    const [a] = await api.auditoria(id);
    expect(a).toMatchObject({
      accion: 'GASTOS_CLIENTE_SOLICITUD_ENVIADA',
      entidad: 'solicitud-gasto-cliente',
      usuarioId: arq.usuarioId,
      obraId: o.obra.id,
    });

    // Bajo el umbral también se puede pedir.
    expect(
      (await api.solicitar(o.cuentaId, { montoEstimado: '10.00' })).status,
    ).toBe(201);

    // Forma y permisos.
    for (const extra of [
      { montoEstimado: '0' },
      { montoEstimado: '1.234' },
      { concepto: '' },
      { moneda: 'USD' },
    ])
      esProblema(await api.solicitar(o.cuentaId, extra), 400, 'VALIDACION');
    for (const s of [adm, o.cliente])
      expect((await api.solicitar(o.cuentaId, {}, s)).status).toBe(403);
    await api.forzarEstado(o.obra.id, 'CANCELADA');
    esProblema(await api.solicitar(o.cuentaId), 409, 'TRANSICION_INVALIDA');
  });

  it('por aprobar no sirve; aprobada, el gasto se carga con otro monto y el cliente ve los dos; no se reusa (CA-3.1, CA-3.2)', async () => {
    const o = await api.obraConCuenta();
    const sol = await api.solicitud(o.cuentaId, { montoEstimado: '120000.00' });
    esProblema(
      await api.cargarGasto(o.cuentaId, o.obra.id, {
        monto: '130000.00',
        solicitudId: sol.id,
      }),
      422,
      'SOLICITUD_GASTO_INVALIDA',
    );

    const a = await api.aprobarSolicitud(sol.id, o.cliente);
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body.solicitud).toMatchObject({
      id: sol.id,
      estado: 'APROBADA',
      respondidaEn: expect.any(String),
    });
    expect(a.body.resumen).toMatchObject({ porAprobar: 0 });
    const aviso = await api.esperarEmail(
      arq.email,
      'RESPUESTA_GASTO_CLIENTE',
      'id',
      sol.id,
    );
    expect(aviso.datos).toMatchObject({ tipo: 'SOLICITUD' });
    expect(
      (await api.auditoria(sol.id)).find(
        (x) => x.accion === 'GASTOS_CLIENTE_SOLICITUD_APROBADA',
      ),
    ).toMatchObject({
      usuarioId: o.usuario.id,
      obraId: o.obra.id,
      ip: expect.any(String),
    });
    // Aprobar de nuevo: 409 (versión vieja o transición).
    esProblema(
      await api.aprobarSolicitud(sol.id, o.cliente, 0),
      409,
      'SOLICITUD_MODIFICADA',
    );
    esProblema(
      await api.aprobarSolicitud(sol.id, o.cliente),
      409,
      'TRANSICION_INVALIDA',
    );

    const g = await api.cargarGasto(o.cuentaId, o.obra.id, {
      monto: '130000.00',
      solicitudId: sol.id,
    });
    expect(g.status, JSON.stringify(g.body)).toBe(201);
    expect(g.body.gasto).toMatchObject({
      estado: 'CARGADO',
      monto: '130000.00',
      montoEstimado: '120000.00',
    });
    expect(g.body.resumen).toMatchObject({ saldo: '-130000.00' });

    const v = (await api.vista(o.obra.id, o.cliente)).body as Vista;
    expect(v.gastos.find((x) => x.id === g.body.gasto.id)).toMatchObject({
      monto: '130000.00',
      montoEstimado: '120000.00',
    });
    expect(v.solicitudes.find((x) => x.id === sol.id)).toMatchObject({
      estado: 'APROBADA',
      gastoId: g.body.gasto.id,
    });

    // Un solo uso.
    esProblema(
      await api.cargarGasto(o.cuentaId, o.obra.id, {
        monto: '1.00',
        solicitudId: sol.id,
      }),
      422,
      'SOLICITUD_GASTO_INVALIDA',
    );
  });

  it('aprobada pero sin ticket, el gasto igual queda Pendiente de aceptación (H2)', async () => {
    const o = await api.obraConCuenta();
    const solicitudId = await api.solicitudAprobada(o.cuentaId, o.cliente);
    const g = await api.gasto(o.cuentaId, o.obra.id, {
      monto: '125000.00',
      solicitudId,
      sinTicket: true,
    });
    expect(g).toMatchObject({
      estado: 'PENDIENTE_ACEPTACION',
      montoEstimado: '120000.00',
    });
    expect(await api.resumen(o.obra.id)).toMatchObject({
      gastado: '0.00',
      porAceptar: 1,
    });
  });

  it('rechazar exige motivo; rechazada es final y no sirve para cargar (H3)', async () => {
    const o = await api.obraConCuenta();
    const sol = await api.solicitud(o.cuentaId);
    for (const motivo of [undefined, '  '])
      esProblema(
        await api.rechazarSolicitud(sol.id, motivo, o.cliente),
        400,
        'VALIDACION',
      );
    const r = await api.rechazarSolicitud(sol.id, 'Muy caro', o.cliente);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.solicitud).toMatchObject({
      estado: 'RECHAZADA',
      motivo: 'Muy caro',
    });
    const aviso = await api.esperarEmail(
      arq.email,
      'RESPUESTA_GASTO_CLIENTE',
      'id',
      sol.id,
    );
    expect(aviso.datos).toMatchObject({
      tipo: 'SOLICITUD',
      motivo: 'Muy caro',
    });
    expect((await api.auditoria(sol.id)).map((x) => x.accion)).toContain(
      'GASTOS_CLIENTE_SOLICITUD_RECHAZADA',
    );
    esProblema(
      await api.aprobarSolicitud(sol.id, o.cliente),
      409,
      'TRANSICION_INVALIDA',
    );
    esProblema(
      await api.cargarGasto(o.cuentaId, o.obra.id, {
        monto: '120000.00',
        solicitudId: sol.id,
      }),
      422,
      'SOLICITUD_GASTO_INVALIDA',
    );
  });

  it('una solicitud de otra cuenta (otra moneda u otra obra) no sirve: 422', async () => {
    const o = await api.obraConCuenta();
    const usd = await api.cuenta(o.obra.id, 'USD');
    const deUsd = await api.solicitudAprobada(usd.id, o.cliente, {
      montoEstimado: '500.00',
    });
    const otra = await api.obraConCuenta();
    const deOtra = await api.solicitudAprobada(otra.cuentaId, otra.cliente);
    for (const solicitudId of [deUsd, deOtra, randomUUID()])
      esProblema(
        await api.cargarGasto(o.cuentaId, o.obra.id, {
          monto: '120000.00',
          solicitudId,
        }),
        422,
        'SOLICITUD_GASTO_INVALIDA',
      );
  });

  it('decide el titular o un contacto Completo; el Solo lectura, la Arquitecta y Administración 403; el cliente de otra obra 404 (CA-4.2, Const. II)', async () => {
    const o = await api.obraConCuenta();
    const completo = await api.contacto(o.ficha.id, 'COMPLETO');
    const lectura = await api.contacto(o.ficha.id, 'SOLO_LECTURA');
    const otro = await api.obraConCliente();
    const sol = await api.solicitud(o.cuentaId);

    for (const s of [lectura.sesion, arq, adm]) {
      expect((await api.aprobarSolicitud(sol.id, s)).status).toBe(403);
      expect((await api.rechazarSolicitud(sol.id, 'x', s)).status).toBe(403);
    }
    esProblema(
      await api.aprobarSolicitud(sol.id, otro.cliente),
      404,
      'NO_ENCONTRADO',
    );
    const r = await api.aprobarSolicitud(sol.id, completo.sesion);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(
      (
        await ctx.prisma.solicitudGastoCliente.findUniqueOrThrow({
          where: { id: sol.id },
        })
      ).respondidaPor,
    ).toBe(completo.usuario.id);
    // Con la obra cancelada no se decide (H11).
    const otraSol = await api.solicitud(o.cuentaId);
    await api.forzarEstado(o.obra.id, 'CANCELADA');
    esProblema(
      await api.aprobarSolicitud(otraSol.id, o.cliente),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('dos cargas simultáneas con la misma solicitud: una sola gana (plan §10)', async () => {
    const o = await api.obraConCuenta();
    const solicitudId = await api.solicitudAprobada(o.cuentaId, o.cliente);
    const [t1, t2] = await Promise.all([
      api.subirTicket(o.obra.id),
      api.subirTicket(o.obra.id),
    ]);
    const rs = await Promise.all([
      api.cargarGasto(o.cuentaId, o.obra.id, {
        monto: '120000.00',
        solicitudId,
        ticketId: t1,
      }),
      api.cargarGasto(o.cuentaId, o.obra.id, {
        monto: '120000.00',
        solicitudId,
        ticketId: t2,
      }),
    ]);
    expect(rs.map((x) => x.status).sort((a, b) => a - b)).toEqual([201, 422]);
    expect(
      await ctx.prisma.gastoCliente.count({ where: { solicitudId } }),
    ).toBe(1);
  });
});
