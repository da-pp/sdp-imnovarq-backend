// T014 (spec 004, RF-10, RF-11): cuotas y pagos en USD con saldos separados
// por moneda (sin conversión) y el estado de cuenta del cliente; ABM de las
// cuentas bancarias del estudio (configuración).
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiCobros } from './apoyo/cobros.js';
import { crearContacto } from './apoyo/presupuestos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Estado de cuenta y pagos en USD (RF-10, RF-11)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiCobros>;

  /** Cliente con una obra en pesos (seña pagada) y un encargo en dólares. */
  async function clienteConDosMonedas() {
    const a = await api.aceptada([
      { numero: 1, porcentaje: '60', disparadorTipo: 'AL_ACEPTAR' },
      {
        numero: 2,
        porcentaje: '40',
        disparadorTipo: 'HITO_EVENTO',
        disparadorValor: { hito: 'Contra entrega' },
      },
    ]);
    await api.pagar(adm, a.cliente, a.cuotas[0]);
    const usd = await api.encargoListo({
      clienteId: a.ficha.id,
      moneda: 'USD',
    });
    const { token } = await api.enviar(usd.id);
    await api.publico.aceptar(
      token,
      {
        aceptaTerminos: true,
        partidas: usd.partidas.map((x: { id: string }) => x.id),
      },
      a.cliente.auth,
    );
    const [senaUsd] = await api.esperarCuotas(usd.id);
    const comp = await api.subirComprobante(
      a.cliente,
      senaUsd.id,
      senaUsd.monto.toFixed(2),
    );
    return { ...a, usd, senaUsd, comp };
  }

  beforeAll(async () => {
    ctx = await crearAppDePrueba({ reales: ['presupuestos', 'clientes'] });
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCobros(ctx, arq);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it('el cliente ve su plan completo con pagos, comprobantes, recibos y saldo por moneda (CA-11.1, CA-10.1)', async () => {
    const { p, usd, cliente, cuotas, senaUsd, comp } =
      await clienteConDosMonedas();
    const res = await api.como(cliente).get('/estado-de-cuenta');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const ars = res.body.presupuestos.find(
      (x: { id: string }) => x.id === p.id,
    );
    expect(ars.moneda).toBe('ARS');
    expect(
      ars.cuotas.map((c: { numero: number; estado: string }) => [
        c.numero,
        c.estado,
      ]),
    ).toEqual([
      [1, 'PAGADA'],
      [2, 'PROGRAMADA'],
    ]);
    const sena = ars.cuotas[0];
    expect(sena.id).toBe(cuotas[0].id);
    expect(sena.disparadorTipo).toBe('AL_ACEPTAR');
    expect(sena.pago).toMatchObject({ monto: '600.00', moneda: 'ARS' });
    expect(sena.recibos).toEqual([
      expect.objectContaining({
        estado: 'EMITIDO',
        numero: expect.stringMatching(/^REC-/),
      }),
    ]);
    expect(sena.comprobantes).toEqual([
      expect.objectContaining({ estado: 'VALIDADO' }),
    ]);

    const enUsd = res.body.presupuestos.find(
      (x: { id: string }) => x.id === usd.id,
    );
    expect(enUsd.moneda).toBe('USD');
    expect(enUsd.cuotas[0]).toMatchObject({
      id: senaUsd.id,
      estado: 'EN_VALIDACION',
      pago: null,
    });
    expect(
      enUsd.cuotas[0].comprobantes.map((c: { id: string }) => c.id),
    ).toEqual([comp.id]);

    // Saldos separados, sin conversión.
    const totalUsd = (await api.cuotasDe(usd.id))
      .reduce((t, c) => t + Number(c.monto), 0)
      .toFixed(2);
    expect(res.body.saldos).toEqual([
      {
        moneda: 'ARS',
        total: '1000.00',
        pagado: '600.00',
        pendiente: '400.00',
      },
      { moneda: 'USD', total: totalUsd, pagado: '0.00', pendiente: totalUsd },
    ]);
  });

  it('validar el pago en USD lo registra en USD (CA-10.1)', async () => {
    const { senaUsd, comp } = await clienteConDosMonedas();
    const r = await api.validarCuota(adm, senaUsd.id, {
      montoRecibido: senaUsd.monto.toFixed(2),
      comprobantes: [comp.id],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.pago.moneda).toBe('USD');
  });

  it('un contacto de varios clientes elige de cuál ver la cuenta (CA-11.1, T037)', async () => {
    const uno = await api.aceptada();
    const otro = await api.aceptada();
    const ajeno = await api.aceptada();
    const usuario = await crearContacto(ctx, uno.ficha.id, 'COMPLETO');
    await ctx.prisma.contactoAdicional.create({
      data: {
        usuarioId: usuario.id,
        clienteId: otro.ficha.id,
        permiso: 'SOLO_LECTURA',
      },
    });
    const s = await iniciarSesion(ctx, usuario.email);

    const lista = await api.como(s).get('/estado-de-cuenta/clientes');
    expect(lista.status, JSON.stringify(lista.body)).toBe(200);
    expect(lista.body.map((c: { id: string }) => c.id).sort()).toEqual(
      [uno.ficha.id, otro.ficha.id].sort(),
    );
    expect(
      lista.body.find((c: { id: string }) => c.id === uno.ficha.id).nombre,
    ).toBe(`${uno.ficha.nombre} ${uno.ficha.apellido}`);

    const cuenta = await api
      .como(s)
      .get(`/estado-de-cuenta?clienteId=${otro.ficha.id}`);
    expect(cuenta.status).toBe(200);
    expect(cuenta.body.clienteId).toBe(otro.ficha.id);
    esProblema(
      await api.como(s).get(`/estado-de-cuenta?clienteId=${ajeno.ficha.id}`),
      404,
      'NO_ENCONTRADO',
    );

    // El titular tiene uno solo; el estudio no tiene «clientes propios».
    const titular = await api
      .como(uno.cliente)
      .get('/estado-de-cuenta/clientes');
    expect(titular.body.map((c: { id: string }) => c.id)).toEqual([
      uno.ficha.id,
    ]);
    expect(
      (await api.como(adm).get('/estado-de-cuenta/clientes')).body,
    ).toEqual([]);
  });

  it('el estudio consulta el de un cliente; el cliente solo el suyo', async () => {
    const { ficha, p, cliente } = await clienteConDosMonedas();
    const res = await api
      .como(adm)
      .get(`/estado-de-cuenta?clienteId=${ficha.id}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.presupuestos.map((x: { id: string }) => x.id)).toContain(
      p.id,
    );
    esProblema(await api.como(adm).get('/estado-de-cuenta'), 400, 'VALIDACION');
    const otro = await api.aceptada();
    esProblema(
      await api
        .como(cliente)
        .get(`/estado-de-cuenta?clienteId=${otro.ficha.id}`),
      404,
      'NO_ENCONTRADO',
    );
  });

  describe('cuentas bancarias del estudio (CA-1.1)', () => {
    let sis: Sesion;

    beforeAll(async () => {
      sis = await sesionComo(ctx, 'SISTEMA');
    });

    it('Sistema las da de alta, edita y desactiva; la Arquitecta las lee', async () => {
      const alias = `PRUEBA.${randomUUID().slice(0, 8)}`;
      const alta = await api.como(sis).post('/cuentas-bancarias', {
        moneda: 'USD',
        banco: 'Banco de prueba',
        titular: 'Estudio Innovarq',
        cuit: '30-71234567-8',
        alias,
      });
      expect(alta.status, JSON.stringify(alta.body)).toBe(201);
      expect(alta.body).toMatchObject({
        moneda: 'USD',
        alias,
        cbu: null,
        activa: true,
      });

      const edicion = await api
        .como(sis)
        .put(`/cuentas-bancarias/${alta.body.id}`, {
          ...alta.body,
          id: undefined,
          activa: false,
          banco: 'Otro banco',
        });
      expect(edicion.status, JSON.stringify(edicion.body)).toBe(200);
      expect(edicion.body).toMatchObject({
        activa: false,
        banco: 'Otro banco',
      });

      const lista = await api.como(arq).get('/cuentas-bancarias');
      expect(lista.status).toBe(200);
      expect(
        lista.body.find((c: { id: string }) => c.id === alta.body.id),
      ).toMatchObject({ activa: false });

      await ctx.prisma.cuentaBancariaEstudio.delete({
        where: { id: alta.body.id },
      });
    });

    it('el alta y cada cambio de la cuenta (el CBU incluido) quedan auditados (Constitución IV, T032)', async () => {
      const alta = await api.como(sis).post('/cuentas-bancarias', {
        moneda: 'ARS',
        banco: 'Banco auditado',
        titular: 'Estudio Innovarq',
        cuit: '30-71234567-8',
        cbu: '0110599520000001234567',
      });
      expect(alta.status, JSON.stringify(alta.body)).toBe(201);
      const nuevo = '2850590940090418135201';
      const e = await api.como(sis).put(`/cuentas-bancarias/${alta.body.id}`, {
        moneda: 'ARS',
        banco: 'Banco auditado',
        titular: 'Estudio Innovarq',
        cuit: '30-71234567-8',
        cbu: nuevo,
        activa: true,
      });
      expect(e.status, JSON.stringify(e.body)).toBe(200);
      const registros = await ctx.prisma.registroAuditoria.findMany({
        where: { entidad: 'cuenta-bancaria', entidadId: alta.body.id },
        orderBy: { fecha: 'asc' },
      });
      expect(registros.map((r) => r.accion)).toEqual([
        'CUENTA_BANCARIA_CREADA',
        'CUENTA_BANCARIA_EDITADA',
      ]);
      expect(registros[1].usuarioId).toBe(sis.usuarioId);
      expect(registros[1].detalle).toMatchObject({
        antes: expect.objectContaining({ cbu: '0110599520000001234567' }),
        despues: expect.objectContaining({ cbu: nuevo }),
      });
      await ctx.prisma.cuentaBancariaEstudio.delete({
        where: { id: alta.body.id },
      });
    });

    it('exige CBU o alias y un CBU de 22 dígitos', async () => {
      const base = {
        moneda: 'ARS',
        banco: 'B',
        titular: 'T',
        cuit: '30-71234567-8',
      };
      esProblema(
        await api.como(sis).post('/cuentas-bancarias', base),
        400,
        'VALIDACION',
      );
      esProblema(
        await api.como(sis).post('/cuentas-bancarias', { ...base, cbu: '123' }),
        400,
        'VALIDACION',
      );
    });

    it('nadie más las edita (matriz: configuracion EDITAR)', async () => {
      const datos = {
        moneda: 'ARS',
        banco: 'B',
        titular: 'T',
        cuit: '30-71234567-8',
        alias: 'X.Y.Z',
      };
      for (const s of [arq, adm])
        esProblema(
          await api.como(s).post('/cuentas-bancarias', datos),
          403,
          'SIN_PERMISO',
        );
      const { cliente } = await api.aceptada();
      esProblema(
        await api.como(cliente).get('/cuentas-bancarias'),
        403,
        'SIN_PERMISO',
      );
    });
  });
});
