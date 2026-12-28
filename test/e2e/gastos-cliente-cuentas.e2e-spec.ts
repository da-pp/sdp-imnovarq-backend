// Spec 012, T004: cuentas del cliente (RF-1). La Arquitecta configura por obra
// y moneda la modalidad, el umbral y el mínimo (CA-1.1, regla 6); el cambio
// de modalidad solo con saldo cero, con historial y auditoría (CA-1.2); sin
// cuenta en esa moneda, la compra que paga el cliente da 422 (H1); solo con la
// obra Pendiente de inicio, En curso o Suspendida (H11).
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiGastosCliente, type Vista } from './apoyo/gastos-cliente.js';
import { apiMateriales } from './apoyo/materiales.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Gastos del cliente: cuentas (RF-1)', () => {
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

  it('sin cuentas, la vista devuelve cuentas vacías y liquidada (H1, H9)', async () => {
    const o = await api.obraConCliente();
    const r = await api.vista(o.obra.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      obra: {
        id: o.obra.id,
        nombre: o.obra.nombre,
        estado: 'PENDIENTE_DE_INICIO',
      },
      cuentas: [],
      solicitudes: [],
      gastos: [],
      movimientos: [],
      historial: [],
      liquidada: true,
    });
    expect(r.body.puedo.configurar).toBe(true);
  });

  it('configura ARS en cuenta corriente y USD en fondo en la misma obra; la vista trae las dos (CA-1.1, regla 6)', async () => {
    const o = await api.obraConCliente();
    const ars = await api.configurar(o.obra.id, 'ARS');
    expect(ars.status, JSON.stringify(ars.body)).toBe(201);
    expect(ars.body).toMatchObject({
      id: expect.any(String),
      version: 0,
      moneda: 'ARS',
      modalidad: 'CUENTA_CORRIENTE',
      umbral: '100000.00',
      umbralPorDefecto: true,
      minimoPorDefecto: true,
      bajoMinimo: false,
      resumen: {
        acreditado: '0.00',
        devuelto: '0.00',
        gastado: '0.00',
        saldo: '0.00',
        sentido: 'CERO',
        porAceptar: 0,
        porAprobar: 0,
        porValidar: 0,
      },
    });
    const usd = await api.configurar(o.obra.id, 'USD', {
      modalidad: 'FONDO_ANTICIPADO',
      umbral: '50',
      minimoReposicion: '20.00',
    });
    expect(usd.status, JSON.stringify(usd.body)).toBe(201);
    expect(usd.body).toMatchObject({
      moneda: 'USD',
      modalidad: 'FONDO_ANTICIPADO',
      umbral: '50.00',
      umbralPorDefecto: false,
      minimoReposicion: '20.00',
      minimoPorDefecto: false,
    });
    // La cuenta USD sin umbral propio usa USD 100 (regla 6).
    const otra = await api.obraConCliente();
    expect((await api.cuenta(otra.obra.id, 'USD')).umbral).toBe('100.00');

    for (const s of [arq, adm, o.cliente]) {
      const v = await api.vista(o.obra.id, s);
      expect(v.status, JSON.stringify(v.body)).toBe(200);
      const cuentas = (v.body as Vista).cuentas;
      expect(cuentas.map((c) => c.moneda).sort()).toEqual(['ARS', 'USD']);
      expect(cuentas.find((c) => c.moneda === 'USD')?.modalidad).toBe(
        'FONDO_ANTICIPADO',
      );
    }
    expect((await api.vista(o.obra.id, o.cliente)).body.puedo.configurar).toBe(
      false,
    );

    // Una cuenta por obra y moneda: en la base hay dos filas.
    expect(
      await ctx.prisma.cuentaCliente.count({ where: { obraId: o.obra.id } }),
    ).toBe(2);
    // Configurar es auditado (Const. IV) y queda en el historial.
    const [a] = await api.auditoria(ars.body.id);
    expect(a).toMatchObject({
      accion: 'GASTOS_CLIENTE_CUENTA_CONFIGURADA',
      entidad: 'cuenta-cliente',
      usuarioId: arq.usuarioId,
      obraId: o.obra.id,
      ip: expect.any(String),
    });
    const v = (await api.vista(o.obra.id)).body as Vista;
    expect(v.historial).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          cuentaId: ars.body.id,
          detalle: expect.objectContaining({
            modalidad: { de: null, a: 'CUENTA_CORRIENTE' },
          }),
        }),
      ]),
    );
  });

  it('cambia la modalidad con saldo cero y queda en el historial; con saldo, 409 SALDO_NO_CERO con el saldo; versión vieja, 409 (CA-1.2)', async () => {
    const o = await api.obraConCuenta();
    const r = await api.configurar(o.obra.id, 'ARS', {
      modalidad: 'FONDO_ANTICIPADO',
      version: 0,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      id: o.cuentaId,
      modalidad: 'FONDO_ANTICIPADO',
      version: 1,
    });
    const v = (await api.vista(o.obra.id)).body as Vista;
    expect(v.historial).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          cuentaId: o.cuentaId,
          detalle: expect.objectContaining({
            modalidad: { de: 'CUENTA_CORRIENTE', a: 'FONDO_ANTICIPADO' },
          }),
        }),
      ]),
    );
    expect(
      (await api.auditoria(o.cuentaId)).filter(
        (x) => x.accion === 'GASTOS_CLIENTE_CUENTA_CONFIGURADA',
      ),
    ).toHaveLength(2);

    // Versión vieja.
    esProblema(
      await api.configurar(o.obra.id, 'ARS', {
        modalidad: 'CUENTA_CORRIENTE',
        version: 0,
      }),
      409,
      'CUENTA_MODIFICADA',
    );

    // Con un gasto cargado el saldo no es cero: no cambia la modalidad.
    await api.gasto(o.cuentaId, o.obra.id, { monto: '1500.00' });
    const con = await api.configurar(o.obra.id, 'ARS', {
      modalidad: 'CUENTA_CORRIENTE',
      version: 1,
    });
    esProblema(con, 409, 'SALDO_NO_CERO');
    expect(con.body.detalle).toEqual({
      saldo: '-1500.00',
      moneda: 'ARS',
      porValidar: 0,
    });
    expect(
      (
        await ctx.prisma.cuentaCliente.findUniqueOrThrow({
          where: { id: o.cuentaId },
        })
      ).modalidad,
    ).toBe('FONDO_ANTICIPADO');

    // El umbral y el mínimo sí se ajustan con saldo; no tocan lo ya cargado (§11).
    const ajuste = await api.configurar(o.obra.id, 'ARS', {
      modalidad: 'FONDO_ANTICIPADO',
      umbral: '500.00',
      minimoReposicion: '100.00',
      version: 1,
    });
    expect(ajuste.status, JSON.stringify(ajuste.body)).toBe(200);
    expect(ajuste.body).toMatchObject({
      umbral: '500.00',
      umbralPorDefecto: false,
      minimoReposicion: '100.00',
      resumen: { gastado: '1500.00', saldo: '-1500.00' },
    });
    // Volver al valor por defecto (null).
    const defecto = await api.configurar(o.obra.id, 'ARS', {
      modalidad: 'FONDO_ANTICIPADO',
      umbral: null,
      minimoReposicion: null,
      version: 2,
    });
    expect(defecto.body).toMatchObject({
      umbral: '100000.00',
      umbralPorDefecto: true,
      minimoPorDefecto: true,
    });
  });

  it('con saldo cero pero un comprobante por validar no cambia la modalidad: 409 SALDO_NO_CERO con porValidar; validado o rechazado, sí (CA-1.2, T019)', async () => {
    const o = await api.obraConCuenta();
    const m = await api.pago(o.cuentaId, o.obra.id, o.cliente, '200.00');
    expect(await api.resumen(o.obra.id)).toMatchObject({
      saldo: '0.00',
      porValidar: 1,
    });
    const con = await api.configurar(o.obra.id, 'ARS', {
      modalidad: 'FONDO_ANTICIPADO',
      version: 0,
    });
    esProblema(con, 409, 'SALDO_NO_CERO');
    expect(con.body.detalle).toEqual({
      saldo: '0.00',
      moneda: 'ARS',
      porValidar: 1,
    });
    expect(
      (
        await ctx.prisma.cuentaCliente.findUniqueOrThrow({
          where: { id: o.cuentaId },
        })
      ).modalidad,
    ).toBe('CUENTA_CORRIENTE');

    expect((await api.rechazarMovimiento(m.id, 'Ilegible')).status).toBe(200);
    const sin = await api.configurar(o.obra.id, 'ARS', {
      modalidad: 'FONDO_ANTICIPADO',
      version: 0,
    });
    expect(sin.status, JSON.stringify(sin.body)).toBe(200);
    expect(sin.body).toMatchObject({ modalidad: 'FONDO_ANTICIPADO' });
  });

  it('forma inválida: 400 (modalidad, moneda, umbral cero, mínimo negativo, campos de más)', async () => {
    const o = await api.obraConCliente();
    for (const d of [
      { modalidad: 'OTRA' },
      { umbral: '0' },
      { umbral: '1.234' },
      { minimoReposicion: '-1.00' },
      { extra: true },
    ])
      esProblema(
        await api.configurar(o.obra.id, 'ARS', d as object),
        400,
        'VALIDACION',
      );
    esProblema(
      await api.put(
        `/obras/${o.obra.id}/cuenta-cliente/EUR`,
        { modalidad: 'CUENTA_CORRIENTE', umbral: null, minimoReposicion: null },
        arq,
      ),
      400,
      'VALIDACION',
    );
    expect(
      await ctx.prisma.cuentaCliente.count({ where: { obraId: o.obra.id } }),
    ).toBe(0);
  });

  it('solo la Arquitecta configura: cliente, Administración y perfiles externos 403; otra obra del cliente 404 al leer (H6, Const. II)', async () => {
    const o = await api.obraConCliente();
    const otro = await api.obraConCliente();
    for (const s of [
      o.cliente,
      adm,
      await sesionComo(ctx, 'DISENADOR'),
      await sesionComo(ctx, 'CONTRATISTA'),
      await sesionComo(ctx, 'SISTEMA'),
    ])
      expect((await api.configurar(o.obra.id, 'ARS', {}, s)).status).toBe(403);
    expect(
      await ctx.prisma.cuentaCliente.count({ where: { obraId: o.obra.id } }),
    ).toBe(0);
    esProblema(await api.vista(o.obra.id, otro.cliente), 404, 'NO_ENCONTRADO');
  });

  it('con la obra cancelada, finalizada, en garantía o cerrada no se configura; suspendida y en curso sí (H11)', async () => {
    const o = await api.obraConCliente();
    for (const estado of [
      'CANCELADA',
      'FINALIZADA',
      'EN_GARANTIA',
      'CERRADA',
    ] as const) {
      await api.forzarEstado(o.obra.id, estado);
      esProblema(
        await api.configurar(o.obra.id, 'ARS'),
        409,
        'TRANSICION_INVALIDA',
      );
    }
    await api.forzarEstado(o.obra.id, 'SUSPENDIDA');
    expect((await api.configurar(o.obra.id, 'ARS')).status).toBe(201);
    await api.forzarEstado(o.obra.id, 'EN_CURSO');
    expect((await api.configurar(o.obra.id, 'USD')).status).toBe(201);
  });

  it('lista del estudio: la Arquitecta y Administración la ven; el cliente 403 (plan §6.1)', async () => {
    const o = await api.obraConCuenta({ modalidad: 'FONDO_ANTICIPADO' });
    for (const s of [arq, adm]) {
      const r = await api.get('/gastos-cliente/cuentas', s);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const fila = (
        r.body as {
          obra: { id: string };
          cliente: { nombre: string };
          moneda: string;
          modalidad: string;
          resumen: { saldo: string };
        }[]
      ).find((x) => x.obra.id === o.obra.id);
      expect(fila).toMatchObject({
        obra: { id: o.obra.id, nombre: o.obra.nombre },
        cliente: { nombre: expect.stringContaining(o.ficha.nombre) },
        moneda: 'ARS',
        modalidad: 'FONDO_ANTICIPADO',
        resumen: { saldo: '0.00', sentido: 'CERO' },
      });
    }
    expect((await api.get('/gastos-cliente/cuentas', o.cliente)).status).toBe(
      403,
    );
  });

  it('la cuenta es por moneda: con ARS configurada, una compra que paga el cliente en USD da 422 (H1)', async () => {
    const mat = apiMateriales(ctx, arq, adm);
    const o = await mat.obraConPedidos();
    for (const id of o.pedidoIds) await mat.aprobar(id);
    await api.cuenta(o.obra.id, 'ARS');
    esProblema(
      await mat.registrarCompra(o.obra.id, {
        pedidoIds: o.pedidoIds,
        proveedor: 'Pinturería Centro',
        monto: '50.00',
        moneda: 'USD',
        paga: 'CLIENTE',
        entrega: mat.entrega(o.contratista.usuarioId),
      }),
      422,
      'CUENTA_CLIENTE_SIN_CONFIGURAR',
    );
    expect(
      await ctx.prisma.compraMaterial.count({ where: { obraId: o.obra.id } }),
    ).toBe(0);
  }, 40_000);
});
