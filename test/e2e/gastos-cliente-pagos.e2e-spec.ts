// Spec 012, T006: pagos, depósitos y fondo (RF-4, RF-5, regla 5). El cliente
// sube el comprobante; Administración valida con recibo REC (misma serie que
// la 004) o rechaza con motivo; la imputación va del gasto más viejo al más
// nuevo; en fondo anticipado el gasto cubierto queda Pagado al instante; el
// aviso de reposición sale una vez por cruce; pago manual y devolución; la
// 004 no cambia; concurrencia e idempotencia.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import {
  apiGastosCliente,
  type Movimiento,
  textoPdf,
} from './apoyo/gastos-cliente.js';
import { archivoDePrueba, diaArgentina } from './apoyo/legajos.js';
import { eventosOutbox } from './apoyo/presupuestos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

const RECIBO = /^REC-\d{4}-\d{4,}$/;
const nro = (numero: string) => Number(numero.split('-')[2]);

describe('Gastos del cliente: pagos, depósitos y fondo (RF-4, RF-5)', () => {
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

  it('cuenta corriente: comprobante, validación con recibo REC correlativo con la 004, imputación del más viejo al más nuevo; parcial, exacto y de más (CA-4.3, H4, H5)', async () => {
    const o = await api.obraConCuenta();
    const g1 = await api.gasto(o.cuentaId, o.obra.id, { monto: '1000.00' });
    const g2 = await api.gasto(o.cuentaId, o.obra.id, { monto: '2000.00' });
    const g3 = await api.gasto(o.cuentaId, o.obra.id, { monto: '3000.00' });

    // El cliente sube el comprobante: queda Subido y no mueve el saldo.
    const comprobanteId = await api.subirComprobante(o.obra.id, o.cliente);
    const id = randomUUID();
    const r = await api.pagar(o.cuentaId, o.obra.id, o.cliente, {
      id,
      monto: '2500',
      comprobanteId,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.movimiento).toMatchObject({
      id,
      tipo: 'PAGO_SALDO',
      estado: 'SUBIDO',
      montoDeclarado: '2500.00',
      monto: null,
      fecha: diaArgentina(),
      fechaAcreditacion: null,
      medio: 'TRANSFERENCIA',
      motivo: null,
      tieneComprobante: true,
      version: 0,
    });
    expect(r.body.resumen).toMatchObject({
      acreditado: '0.00',
      saldo: '-6000.00',
      porValidar: 1,
    });
    await api.esperarEmail(
      adm.email,
      'COMPROBANTE_CUENTA_SUBIDO',
      'movimientoId',
      id,
    );
    expect((await api.auditoria(id))[0]).toMatchObject({
      accion: 'GASTOS_CLIENTE_COMPROBANTE_SUBIDO',
      entidad: 'movimiento-cuenta-cliente',
      usuarioId: o.usuario.id,
      obraId: o.obra.id,
    });

    // Panel de Administración.
    const panel = await api.get(
      '/gastos-cliente/comprobantes?estado=SUBIDO',
      adm,
    );
    expect(panel.status, JSON.stringify(panel.body)).toBe(200);
    expect(
      (panel.body as { movimiento: { id: string } }[]).find(
        (x) => x.movimiento.id === id,
      ),
    ).toMatchObject({
      movimiento: { id, estado: 'SUBIDO' },
      cuenta: { id: o.cuentaId, moneda: 'ARS', modalidad: 'CUENTA_CORRIENTE' },
      obra: { id: o.obra.id, nombre: o.obra.nombre },
      cliente: { nombre: expect.any(String) },
      resumen: { saldo: '-6000.00' },
    });

    // Administración valida: recibo REC y el primer gasto queda Pagado.
    const v = await api.validar(id, { montoAcreditado: '2500.00' });
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    const m = v.body.movimiento as Movimiento;
    expect(m).toMatchObject({
      estado: 'VALIDADO',
      monto: '2500.00',
      fechaAcreditacion: diaArgentina(),
      recibo: { numero: expect.stringMatching(RECIBO) },
    });
    expect(v.body.resumen).toMatchObject({
      acreditado: '2500.00',
      gastado: '6000.00',
      saldo: '-3500.00',
      sentido: 'EN_CONTRA',
      porValidar: 0,
    });
    expect(await api.estadoGasto(g1.id)).toBe('PAGADO');
    expect(await api.estadoGasto(g2.id)).toBe('CARGADO');
    expect(await api.estadoGasto(g3.id)).toBe('CARGADO');
    const aviso = await api.esperarEmail(
      o.usuario.email,
      'PAGO_CUENTA_VALIDADO',
      'movimientoId',
      id,
    );
    expect(aviso.datos).toMatchObject({ recibo: m.recibo!.numero });
    expect((await api.auditoria(id)).map((x) => x.accion)).toContain(
      'GASTOS_CLIENTE_PAGO_VALIDADO',
    );

    // Misma serie que la 004: después del recibo de la seña.
    const sena = await ctx.prisma.recibo.findFirstOrThrow({
      where: { pago: { cuota: { presupuestoId: o.presupuesto.id } } },
    });
    expect(m.recibo!.numero.slice(0, 9)).toBe(sena.numero.slice(0, 9));
    expect(nro(m.recibo!.numero)).toBeGreaterThan(nro(sena.numero));

    // El PDF del recibo dice "Gastos del cliente".
    const pdf = await esperarA(
      async () => {
        const res = await api.descargar(
          `/movimientos-cuenta/${id}/recibo`,
          o.cliente,
        );
        return res.status === 200 ? res : null;
      },
      { timeoutMs: 30_000 },
    );
    expect(pdf.headers['content-type']).toContain('application/pdf');
    const texto = await textoPdf(pdf.body as Buffer);
    expect(texto).toContain('Gastos del cliente');
    expect(texto).toContain(m.recibo!.numero);

    // Validar de nuevo: 409.
    esProblema(await api.validar(id), 409, 'COMPROBANTE_YA_REVISADO');
    esProblema(
      await api.validar(id, { version: 0 }),
      409,
      'MOVIMIENTO_MODIFICADO',
    );

    // Exacto: paga los dos que quedan y deja la cuenta en cero.
    const exacto = await api.acreditar(
      o.cuentaId,
      o.obra.id,
      o.cliente,
      '3500.00',
    );
    expect(exacto.resumen).toMatchObject({ saldo: '0.00', sentido: 'CERO' });
    expect(nro(exacto.movimiento.recibo!.numero)).toBeGreaterThan(
      nro(m.recibo!.numero),
    );
    for (const g of [g2, g3])
      expect(await api.estadoGasto(g.id)).toBe('PAGADO');

    // De más: queda a favor, y el gasto siguiente se paga al cargarse.
    const demas = await api.acreditar(
      o.cuentaId,
      o.obra.id,
      o.cliente,
      '1000.00',
    );
    expect(demas.resumen).toMatchObject({
      saldo: '1000.00',
      sentido: 'A_FAVOR',
    });
    const g4 = await api.gasto(o.cuentaId, o.obra.id, { monto: '400.00' });
    expect(g4.estado).toBe('PAGADO');
    expect(await api.resumen(o.obra.id)).toMatchObject({ saldo: '600.00' });
  }, 60_000);

  it('el pago parcial que no cubre el gasto más viejo no paga ninguno: la imputación no saltea (H5)', async () => {
    const o = await api.obraConCuenta();
    const viejo = await api.gasto(o.cuentaId, o.obra.id, { monto: '1000.00' });
    const nuevo = await api.gasto(o.cuentaId, o.obra.id, { monto: '100.00' });
    const r = await api.acreditar(o.cuentaId, o.obra.id, o.cliente, '500.00');
    expect(r.resumen).toMatchObject({ saldo: '-600.00' });
    expect(await api.estadoGasto(viejo.id)).toBe('CARGADO');
    expect(await api.estadoGasto(nuevo.id)).toBe('CARGADO');
  });

  it('Administración rechaza con motivo: no mueve el saldo, email a quien lo subió y al titular; sin motivo 400 (CA-4.3)', async () => {
    const o = await api.obraConCuenta();
    await api.gasto(o.cuentaId, o.obra.id, { monto: '1000.00' });
    const completo = await api.contacto(o.ficha.id, 'COMPLETO');
    const m = await api.pago(o.cuentaId, o.obra.id, completo.sesion, '1000.00');
    esProblema(
      await api.rechazarMovimiento(m.id, undefined),
      400,
      'VALIDACION',
    );
    const r = await api.rechazarMovimiento(m.id, 'El comprobante no se lee');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.movimiento).toMatchObject({
      estado: 'RECHAZADO',
      motivo: 'El comprobante no se lee',
      recibo: null,
    });
    expect(r.body.resumen).toMatchObject({ saldo: '-1000.00', porValidar: 0 });
    for (const email of [completo.usuario.email, o.usuario.email])
      await api.esperarEmail(
        email,
        'COMPROBANTE_CUENTA_RECHAZADO',
        'movimientoId',
        m.id,
      );
    expect((await api.auditoria(m.id)).map((x) => x.accion)).toContain(
      'GASTOS_CLIENTE_COMPROBANTE_RECHAZADO',
    );
    esProblema(await api.validar(m.id), 409, 'COMPROBANTE_YA_REVISADO');
    esProblema(
      await api.rechazarMovimiento(m.id, 'otra vez'),
      409,
      'COMPROBANTE_YA_REVISADO',
    );
  });

  it('fondo anticipado: el depósito sube el saldo y los gastos cubiertos quedan Pagado al instante (CA-5.1, H5)', async () => {
    const o = await api.obraConCuenta({ modalidad: 'FONDO_ANTICIPADO' });
    const m = await api.pago(o.cuentaId, o.obra.id, o.cliente, '10000.00');
    expect(m.tipo).toBe('DEPOSITO');
    const v = await api.validar(m.id);
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    expect(v.body.resumen).toMatchObject({
      acreditado: '10000.00',
      saldo: '10000.00',
      sentido: 'A_FAVOR',
    });
    const g1 = await api.gasto(o.cuentaId, o.obra.id, { monto: '4000.00' });
    expect(g1.estado).toBe('PAGADO');
    const g2 = await api.gasto(o.cuentaId, o.obra.id, { monto: '7000.00' });
    expect(g2.estado).toBe('CARGADO');
    expect(await api.resumen(o.obra.id)).toMatchObject({
      saldo: '-1000.00',
      sentido: 'EN_CONTRA',
    });
    // El PDF del depósito lo dice.
    const pdf = await esperarA(
      async () => {
        const res = await api.descargar(
          `/movimientos-cuenta/${m.id}/recibo`,
          adm,
        );
        return res.status === 200 ? res : null;
      },
      { timeoutMs: 30_000 },
    );
    expect(await textoPdf(pdf.body as Buffer)).toContain(
      'Gastos del cliente: depósito al fondo',
    );
  }, 60_000);

  it('aviso de reposición: una vez por cruce del 20 % del último depósito; tras reponer, vuelve a avisar (CA-5.2, H7)', async () => {
    const o = await api.obraConCuenta({ modalidad: 'FONDO_ANTICIPADO' });
    await api.acreditar(o.cuentaId, o.obra.id, o.cliente, '100000.00');
    await api.gasto(o.cuentaId, o.obra.id, { monto: '30000.00' });
    const cruce = await api.cargarGasto(o.cuentaId, o.obra.id, {
      monto: '55000.00',
    });
    expect(cruce.body.resumen).toMatchObject({
      saldo: '15000.00',
      minimo: '20000.00',
      bajoMinimo: true,
    });
    const aviso = await api.esperarEmail(
      o.usuario.email,
      'REPOSICION_FONDO_CLIENTE',
      'cuentaId',
      o.cuentaId,
    );
    expect(aviso.datos).toMatchObject({
      saldo: '15000.00',
      minimo: '20000.00',
      moneda: 'ARS',
    });
    // Otro gasto por debajo no repite.
    await api.gasto(o.cuentaId, o.obra.id, { monto: '1000.00' });

    // Repone 50.000: el mínimo pasa a 10.000 y un nuevo cruce vuelve a avisar.
    const repo = await api.acreditar(
      o.cuentaId,
      o.obra.id,
      o.cliente,
      '50000.00',
    );
    expect(repo.resumen).toMatchObject({
      saldo: '64000.00',
      minimo: '10000.00',
      bajoMinimo: false,
    });
    await api.gasto(o.cuentaId, o.obra.id, { monto: '60000.00' });
    await esperarA(
      async () =>
        api.emails(
          o.usuario.email,
          'REPOSICION_FONDO_CLIENTE',
          'cuentaId',
          o.cuentaId,
        ).length >= 2,
      { timeoutMs: 10_000 },
    );
    const eventos = (
      await eventosOutbox(ctx, 'gastos-cliente.reposicion')
    ).filter((e) => e.cuentaId === o.cuentaId);
    expect(eventos).toEqual([
      { cuentaId: o.cuentaId, saldo: '15000.00', minimo: '20000.00' },
      { cuentaId: o.cuentaId, saldo: '4000.00', minimo: '10000.00' },
    ]);
    expect(
      api.emails(
        o.usuario.email,
        'REPOSICION_FONDO_CLIENTE',
        'cuentaId',
        o.cuentaId,
      ),
    ).toHaveLength(2);
  }, 60_000);

  it('el mínimo por obra pisa el 20 %; en cuenta corriente no hay aviso de reposición (H7)', async () => {
    const o = await api.obraConCuenta({
      modalidad: 'FONDO_ANTICIPADO',
      minimoReposicion: '50000.00',
    });
    await api.acreditar(o.cuentaId, o.obra.id, o.cliente, '100000.00');
    await api.gasto(o.cuentaId, o.obra.id, { monto: '60000.00' });
    const aviso = await api.esperarEmail(
      o.usuario.email,
      'REPOSICION_FONDO_CLIENTE',
      'cuentaId',
      o.cuentaId,
    );
    expect(aviso.datos).toMatchObject({
      saldo: '40000.00',
      minimo: '50000.00',
    });

    const cc = await api.obraConCuenta({ minimoReposicion: '50000.00' });
    await api.acreditar(cc.cuentaId, cc.obra.id, cc.cliente, '100000.00');
    await api.gasto(cc.cuentaId, cc.obra.id, { monto: '60000.00' });
    expect(
      (await eventosOutbox(ctx, 'gastos-cliente.reposicion')).filter(
        (e) => e.cuentaId === cc.cuentaId,
      ),
    ).toEqual([]);
  }, 60_000);

  it('pago manual de Administración: nace Validado con recibo REC; el cliente y la Arquitecta no lo registran (H13)', async () => {
    const o = await api.obraConCuenta();
    await api.gasto(o.cuentaId, o.obra.id, { monto: '800.00' });
    const id = randomUUID();
    const r = await api.pagoManual(o.cuentaId, o.obra.id, {
      id,
      monto: '800.00',
      medio: 'EFECTIVO',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.movimiento).toMatchObject({
      id,
      tipo: 'PAGO_SALDO',
      estado: 'VALIDADO',
      monto: '800.00',
      medio: 'EFECTIVO',
      recibo: { numero: expect.stringMatching(RECIBO) },
    });
    expect(r.body.resumen).toMatchObject({ saldo: '0.00' });
    expect((await api.auditoria(id))[0]).toMatchObject({
      accion: 'GASTOS_CLIENTE_PAGO_MANUAL',
      usuarioId: adm.usuarioId,
      obraId: o.obra.id,
    });
    // Idempotente.
    const otra = await api.pagoManual(o.cuentaId, o.obra.id, {
      id,
      monto: '800.00',
      medio: 'EFECTIVO',
      adjuntoId: (
        await ctx.prisma.movimientoCuentaCliente.findUniqueOrThrow({
          where: { id },
        })
      ).comprobanteArchivoId,
    });
    expect(otra.status).toBe(200);
    for (const s of [o.cliente, arq])
      expect(
        (
          await api.post(
            `/cuentas-cliente/${o.cuentaId}/pagos-manuales`,
            {
              id: randomUUID(),
              monto: '1.00',
              medio: 'EFECTIVO',
              fechaAcreditacion: diaArgentina(),
              adjuntoId: randomUUID(),
            },
            s,
          )
        ).status,
      ).toBe(403);
  });

  it('devolución del saldo a favor: hasta el saldo, sin recibo, con email; de más 422; Administración solamente (H8)', async () => {
    const o = await api.obraConCuenta({ modalidad: 'FONDO_ANTICIPADO' });
    await api.acreditar(o.cuentaId, o.obra.id, o.cliente, '10000.00');
    await api.gasto(o.cuentaId, o.obra.id, { monto: '3000.00' });
    esProblema(
      await api.devolver(o.cuentaId, o.obra.id, { monto: '7000.01' }),
      422,
      'DEVOLUCION_SUPERA_SALDO',
    );
    const id = randomUUID();
    const r = await api.devolver(o.cuentaId, o.obra.id, {
      id,
      monto: '7000.00',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.movimiento).toMatchObject({
      id,
      tipo: 'DEVOLUCION',
      estado: 'VALIDADO',
      monto: '7000.00',
      recibo: null,
    });
    expect(r.body.resumen).toMatchObject({
      devuelto: '7000.00',
      saldo: '0.00',
    });
    await api.esperarEmail(
      o.usuario.email,
      'DEVOLUCION_CUENTA_REGISTRADA',
      'movimientoId',
      id,
    );
    expect((await api.auditoria(id))[0]).toMatchObject({
      accion: 'GASTOS_CLIENTE_DEVOLUCION',
      usuarioId: adm.usuarioId,
    });
    for (const s of [o.cliente, arq])
      expect(
        (
          await api.post(
            `/cuentas-cliente/${o.cuentaId}/devoluciones`,
            {
              id: randomUUID(),
              monto: '1.00',
              medio: 'TRANSFERENCIA',
              fecha: diaArgentina(),
              comprobanteId: randomUUID(),
            },
            s,
          )
        ).status,
      ).toBe(403);
  });

  it('la 004 no cambia: cuotas, comprobantes, pagos, recibos y lo pagado de la obra quedan igual (regla 5, 004 CA-9.2)', async () => {
    const o = await api.obraConCuenta();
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
    });
    const antes = await foto();
    await api.gasto(o.cuentaId, o.obra.id, { monto: '5000.00' });
    await api.acreditar(o.cuentaId, o.obra.id, o.cliente, '5000.00');
    await api.pagoManual(o.cuentaId, o.obra.id, { monto: '100.00' });
    expect(await foto()).toEqual(antes);
  });

  it('ARS y USD van por separado: un pago en USD no cambia el saldo en ARS (regla 3)', async () => {
    const o = await api.obraConCuenta();
    const usd = await api.cuenta(o.obra.id, 'USD');
    await api.gasto(o.cuentaId, o.obra.id, { monto: '1000.00' });
    await api.acreditar(usd.id, o.obra.id, o.cliente, '50.00');
    expect(await api.resumen(o.obra.id, 'ARS')).toMatchObject({
      saldo: '-1000.00',
      acreditado: '0.00',
    });
    expect(await api.resumen(o.obra.id, 'USD')).toMatchObject({
      saldo: '50.00',
      acreditado: '50.00',
    });
  });

  it('idempotencia del pago y forma: mismo id 200, otro cuerpo 409; monto cero, fecha futura 400; comprobante ajeno 422', async () => {
    const o = await api.obraConCuenta();
    const comprobanteId = await api.subirComprobante(o.obra.id, o.cliente);
    const cuerpo = { id: randomUUID(), monto: '100.00', comprobanteId };
    expect(
      (await api.pagar(o.cuentaId, o.obra.id, o.cliente, cuerpo)).status,
    ).toBe(201);
    expect(
      (await api.pagar(o.cuentaId, o.obra.id, o.cliente, cuerpo)).status,
    ).toBe(200);
    esProblema(
      await api.pagar(o.cuentaId, o.obra.id, o.cliente, {
        ...cuerpo,
        monto: '200.00',
      }),
      409,
      'ID_EN_USO',
    );
    expect(
      await ctx.prisma.movimientoCuentaCliente.count({
        where: { cuentaId: o.cuentaId },
      }),
    ).toBe(1);

    const otro = await api.subirComprobante(o.obra.id, o.cliente);
    for (const extra of [
      { monto: '0' },
      { monto: '1.234' },
      { fecha: diaArgentina(1) },
    ])
      esProblema(
        await api.pagar(o.cuentaId, o.obra.id, o.cliente, {
          comprobanteId: otro,
          ...extra,
        }),
        400,
        'VALIDACION',
      );
    const ajeno = await archivoDePrueba(ctx, {
      entidad: 'gastos-cliente-comprobante',
      entidadId: o.obra.id,
      subidoPorId: adm.usuarioId,
    });
    for (const id of [ajeno.id, comprobanteId, randomUUID()])
      esProblema(
        await api.pagar(o.cuentaId, o.obra.id, o.cliente, {
          comprobanteId: id,
        }),
        422,
        'COMPROBANTE_INVALIDO',
      );
  });

  it('pagan el titular y el contacto Completo; Solo lectura, Arquitecta y Administración 403; Administración valida, el cliente no; obra cancelada: no se paga, pero se valida lo subido (CA-4.3, H11)', async () => {
    const o = await api.obraConCuenta();
    const lectura = await api.contacto(o.ficha.id, 'SOLO_LECTURA');
    const completo = await api.contacto(o.ficha.id, 'COMPLETO');
    const comprobanteId = await api.subirComprobante(o.obra.id, o.cliente);
    for (const s of [lectura.sesion, arq, adm])
      expect(
        (await api.pagar(o.cuentaId, o.obra.id, s, { comprobanteId })).status,
      ).toBe(403);
    await expect(
      api.subirComprobante(o.obra.id, lectura.sesion),
    ).rejects.toThrow(/403/);
    const m = await api.pago(o.cuentaId, o.obra.id, completo.sesion, '10.00');
    expect(
      (
        await ctx.prisma.movimientoCuentaCliente.findUniqueOrThrow({
          where: { id: m.id },
        })
      ).subidoPor,
    ).toBe(completo.usuario.id);
    for (const s of [o.cliente, arq])
      expect((await api.validar(m.id, {}, s)).status).toBe(403);

    await api.forzarEstado(o.obra.id, 'CANCELADA');
    esProblema(
      await api.pagar(o.cuentaId, o.obra.id, o.cliente, { comprobanteId }),
      409,
      'TRANSICION_INVALIDA',
    );
    const v = await api.validar(m.id);
    expect(v.status, JSON.stringify(v.body)).toBe(200);
  });

  it('concurrencia: dos validaciones del mismo comprobante, una sola; de dos comprobantes distintos, saldo exacto y recibos distintos (plan §10)', async () => {
    const o = await api.obraConCuenta();
    await api.gasto(o.cuentaId, o.obra.id, { monto: '1000.00' });
    const m = await api.pago(o.cuentaId, o.obra.id, o.cliente, '600.00');
    const dobles = await Promise.all([api.validar(m.id), api.validar(m.id)]);
    expect(dobles.map((x) => x.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    const [a, b] = await Promise.all([
      api.pago(o.cuentaId, o.obra.id, o.cliente, '300.00'),
      api.pago(o.cuentaId, o.obra.id, o.cliente, '100.00'),
    ]);
    const vs = await Promise.all([api.validar(a.id), api.validar(b.id)]);
    expect(vs.map((x) => x.status)).toEqual([200, 200]);
    const numeros = vs.map((x) => x.body.movimiento.recibo.numero as string);
    expect(new Set(numeros).size).toBe(2);
    expect(await api.resumen(o.obra.id)).toMatchObject({
      acreditado: '1000.00',
      saldo: '0.00',
    });
    expect(
      await ctx.prisma.gastoCliente.count({
        where: { cuentaId: o.cuentaId, estado: 'PAGADO' },
      }),
    ).toBe(1);
  });
});
