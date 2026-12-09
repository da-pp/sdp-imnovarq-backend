// T006 (spec 004, RF-2, RF-5): Administración valida la cuota cuando lo
// recibido cubre el total (pago, recibo y avisos), la deja en validación si no
// alcanza, o rechaza un comprobante con motivo.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiCobros } from './apoyo/cobros.js';
import { crearUsuario } from './apoyo/datos.js';
import { crearContacto } from './apoyo/presupuestos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

describe('Validación de comprobantes (RF-2)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiCobros>;

  const subir = async (s: Sesion, cuotaId: string, monto: string) => {
    const r = await ctx
      .http()
      .post(`/api/v1/cuotas/${cuotaId}/comprobantes`)
      .set(s.auth)
      .field('monto', monto)
      .field('fecha', '2026-12-07')
      .attach('archivo', PNG, { filename: 't.png', contentType: 'image/png' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as { id: string };
  };

  const version = async (cuotaId: string) =>
    (await ctx.prisma.cuota.findUniqueOrThrow({ where: { id: cuotaId } }))
      .version;

  const validar = async (cuotaId: string, datos: Record<string, unknown>) =>
    api.como(adm).post(`/cuotas/${cuotaId}/validar`, {
      fechaAcreditacion: '2026-12-08',
      version: await version(cuotaId),
      ...datos,
    });

  /** Seña de $1.000 con un comprobante subido por el cliente. */
  async function enValidacion(monto = '1000.00') {
    const a = await api.aceptada();
    const comp = await subir(a.cliente, a.cuotas[0].id, monto);
    return { ...a, cuota: a.cuotas[0], comp };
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

  it('lista los comprobantes por validar con cliente, obra, cuota y monto (CA-2.1)', async () => {
    const { cuota, comp, ficha } = await enValidacion('700.00');
    const res = await api.como(adm).get('/comprobantes?estado=SUBIDO');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const fila = res.body.find((c: { id: string }) => c.id === comp.id);
    expect(fila).toMatchObject({
      estado: 'SUBIDO',
      montoDeclarado: '700.00',
      cuota: { id: cuota.id, numero: 1, monto: '1000.00', moneda: 'ARS' },
      cliente: { id: ficha.id, nombre: `${ficha.nombre} ${ficha.apellido}` },
    });
    expect(fila.presupuesto.objeto).toEqual(expect.any(String));
    // El visor integrado descarga el archivo por la API.
    const archivo = await api.como(adm).get(`/comprobantes/${comp.id}/archivo`);
    expect(archivo.status).toBe(200);
    expect(archivo.headers['content-type']).toContain('image/png');
  });

  it('valida con lo recibido completo: pago, cuota pagada, comprobante validado y recibo (CA-2.2, CA-5.1)', async () => {
    const { cuota, comp, usuario } = await enValidacion();
    const res = await validar(cuota.id, {
      montoRecibido: '1000.00',
      comprobantes: [comp.id],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.cuota).toMatchObject({ id: cuota.id, estado: 'PAGADA' });
    expect(res.body.pago).toMatchObject({
      monto: '1000.00',
      moneda: 'ARS',
      medio: 'TRANSFERENCIA',
      fechaAcreditacion: '2026-12-08',
      comprobanteIds: [comp.id],
      registradoPorId: adm.usuarioId,
    });
    expect(res.body.recibo.numero).toMatch(/^REC-\d{4}-\d{4}$/);
    expect(res.body.recibo.estado).toBe('EMITIDO');
    expect(
      (
        await ctx.prisma.comprobante.findUniqueOrThrow({
          where: { id: comp.id },
        })
      ).estado,
    ).toBe('VALIDADO');

    // Se avisa al cliente y a la Arquitecta (CA-2.2).
    const avisos = await esperarA(async () => {
      const m = ctx.dobles.notificador.enviados.filter(
        (x) => x.tipo === 'PAGO_VALIDADO' && x.datos.cuotaId === cuota.id,
      );
      return m.length >= 2 ? m : null;
    });
    expect(avisos.map((m) => m.para)).toContain(usuario.email);
  });

  it('con varias transferencias valida por la suma (CA-1.2)', async () => {
    const a = await api.aceptada();
    const c1 = await subir(a.cliente, a.cuotas[0].id, '600.00');
    const c2 = await subir(a.cliente, a.cuotas[0].id, '400.00');
    const res = await validar(a.cuotas[0].id, {
      montoRecibido: '1000.00',
      comprobantes: [c1.id, c2.id],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.pago.comprobanteIds.sort()).toEqual([c1.id, c2.id].sort());
  });

  it('si no cubre el total no valida: queda En validación (CA-2.4)', async () => {
    const { cuota, comp } = await enValidacion('600.00');
    esProblema(
      await validar(cuota.id, {
        montoRecibido: '600.00',
        comprobantes: [comp.id],
      }),
      409,
      'MONTO_INSUFICIENTE',
    );
    const c = await ctx.prisma.cuota.findUniqueOrThrow({
      where: { id: cuota.id },
    });
    expect(c.estado).toBe('EN_VALIDACION');
    expect(await ctx.prisma.pago.count({ where: { cuotaId: cuota.id } })).toBe(
      0,
    );
  });

  it('con la cuota cambiada mientras se revisaba, 409 (bloqueo optimista)', async () => {
    const { cuota, comp, cliente } = await enValidacion('600.00');
    const v = await version(cuota.id);
    await subir(cliente, cuota.id, '400.00');
    esProblema(
      await validar(cuota.id, {
        montoRecibido: '1000.00',
        comprobantes: [comp.id],
        version: v,
      }),
      409,
      'CUOTA_MODIFICADA',
    );
  });

  it('el reintento con el mismo id devuelve el mismo pago sin otro recibo (idempotencia)', async () => {
    const { cuota, comp } = await enValidacion();
    const datos = {
      id: randomUUID(),
      montoRecibido: '1000.00',
      comprobantes: [comp.id],
      version: await version(cuota.id),
    };
    const r1 = await validar(cuota.id, datos);
    const r2 = await validar(cuota.id, datos);
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    expect(r2.status, JSON.stringify(r2.body)).toBe(200);
    expect(r2.body.recibo.numero).toBe(r1.body.recibo.numero);
    expect(
      await ctx.prisma.recibo.count({ where: { pago: { cuotaId: cuota.id } } }),
    ).toBe(1);
  });

  it('dos validaciones simultáneas: una sola gana', async () => {
    const { cuota, comp } = await enValidacion();
    const v = await version(cuota.id);
    const rs = await Promise.all(
      [1, 2].map(() =>
        validar(cuota.id, {
          montoRecibido: '1000.00',
          comprobantes: [comp.id],
          version: v,
        }),
      ),
    );
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await ctx.prisma.pago.count({ where: { cuotaId: cuota.id } })).toBe(
      1,
    );
  });

  it('rechaza con motivo: avisa al cliente y la cuota vuelve a Habilitada (CA-2.3)', async () => {
    const { cuota, comp, usuario } = await enValidacion('600.00');
    esProblema(
      await api.como(adm).post(`/comprobantes/${comp.id}/rechazar`, {}),
      400,
      'VALIDACION',
    );
    const res = await api
      .como(adm)
      .post(`/comprobantes/${comp.id}/rechazar`, { motivo: 'Faltan $400' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      estado: 'RECHAZADO',
      motivoRechazo: 'Faltan $400',
    });
    expect(
      (await ctx.prisma.cuota.findUniqueOrThrow({ where: { id: cuota.id } }))
        .estado,
    ).toBe('HABILITADA');
    const aviso = await esperarA(async () =>
      ctx.dobles.notificador.enviados.find(
        (m) =>
          m.tipo === 'COMPROBANTE_RECHAZADO' &&
          m.datos.comprobanteId === comp.id,
      ),
    );
    expect(aviso.para).toBe(usuario.email);
    expect(aviso.datos.motivo).toBe('Faltan $400');
    // Ya revisado: no se rechaza dos veces.
    esProblema(
      await api
        .como(adm)
        .post(`/comprobantes/${comp.id}/rechazar`, { motivo: 'otra vez' }),
      409,
      'COMPROBANTE_YA_REVISADO',
    );
  });

  it('rechazar uno de dos deja la cuota En validación', async () => {
    const a = await api.aceptada();
    const c1 = await subir(a.cliente, a.cuotas[0].id, '600.00');
    await subir(a.cliente, a.cuotas[0].id, '400.00');
    await api
      .como(adm)
      .post(`/comprobantes/${c1.id}/rechazar`, { motivo: 'ilegible' });
    expect(
      (
        await ctx.prisma.cuota.findUniqueOrThrow({
          where: { id: a.cuotas[0].id },
        })
      ).estado,
    ).toBe('EN_VALIDACION');
  });

  it('solo Administración valida y rechaza (matriz: comprobantes-recibos APROBAR)', async () => {
    const { cuota, comp, cliente } = await enValidacion();
    const body = {
      montoRecibido: '1000.00',
      comprobantes: [comp.id],
      fechaAcreditacion: '2026-12-08',
      version: 1,
    };
    for (const s of [arq, cliente])
      esProblema(
        await api.como(s).post(`/cuotas/${cuota.id}/validar`, body),
        403,
        'SIN_PERMISO',
      );
    esProblema(
      await api
        .como(arq)
        .post(`/comprobantes/${comp.id}/rechazar`, { motivo: 'x' }),
      403,
      'SIN_PERMISO',
    );
  });

  it('un comprobante de otra cuota no sirve para validar', async () => {
    const { cuota } = await enValidacion();
    const otra = await enValidacion();
    esProblema(
      await validar(cuota.id, {
        montoRecibido: '1000.00',
        comprobantes: [otra.comp.id],
      }),
      400,
      'VALIDACION',
    );
  });

  it('el cliente ve solo sus comprobantes', async () => {
    const { cliente, comp } = await enValidacion();
    const ajeno = await enValidacion();
    const res = await api.como(cliente).get('/comprobantes');
    expect(res.status).toBe(200);
    const ids = res.body.map((c: { id: string }) => c.id);
    expect(ids).toContain(comp.id);
    expect(ids).not.toContain(ajeno.comp.id);
    esProblema(
      await api.como(cliente).get(`/comprobantes/${ajeno.comp.id}/archivo`),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('avisa a la Arquitecta aunque haya varias cuentas de staff', async () => {
    await crearUsuario(ctx, { perfil: 'ADMINISTRACION' });
    const { cuota, comp } = await enValidacion();
    await validar(cuota.id, {
      montoRecibido: '1000.00',
      comprobantes: [comp.id],
    });
    const arqUsuario = await ctx.prisma.usuario.findUniqueOrThrow({
      where: { id: arq.usuarioId },
    });
    await esperarA(async () =>
      ctx.dobles.notificador.enviados.find(
        (m) =>
          m.tipo === 'PAGO_VALIDADO' &&
          m.para === arqUsuario.email &&
          m.datos.cuotaId === cuota.id,
      ),
    );
  });

  it('validar con parte de los comprobantes cierra los demás de la cuota (T033)', async () => {
    const { cuotas, cliente } = await api.aceptada();
    const uno = await api.subirComprobante(cliente, cuotas[0].id, '1000.00');
    const otro = await api.subirComprobante(cliente, cuotas[0].id, '1000.00');
    const r = await api.validarCuota(adm, cuotas[0].id, {
      montoRecibido: '1000.00',
      comprobantes: [uno.id],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const c = await ctx.prisma.comprobante.findUniqueOrThrow({
      where: { id: otro.id },
    });
    expect(c.estado).toBe('RECHAZADO');
    expect(c.motivoRechazo).toMatch(/ya quedó pagada/);
    expect(
      (
        await ctx.prisma.comprobante.findUniqueOrThrow({
          where: { id: uno.id },
        })
      ).estado,
    ).toBe('VALIDADO');
  });

  it('rechazar todo lo de una cuota ya vencida la deja Vencida (T035)', async () => {
    const { cuotas, cliente } = await api.aceptada();
    await ctx.prisma.cuota.update({
      where: { id: cuotas[0].id },
      data: {
        estado: 'VENCIDA',
        fechaPrevista: new Date('2020-01-10T00:00:00Z'),
      },
    });
    const comp = await api.subirComprobante(cliente, cuotas[0].id, '1000.00');
    const r = await api
      .como(adm)
      .post(`/comprobantes/${comp.id}/rechazar`, { motivo: 'Ilegible' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(
      (
        await ctx.prisma.cuota.findUniqueOrThrow({
          where: { id: cuotas[0].id },
        })
      ).estado,
    ).toBe('VENCIDA');
  });

  it('si lo subió un contacto, el rechazo también le llega al titular (T035)', async () => {
    const { cuotas, ficha, usuario } = await api.aceptada();
    const contacto = await crearContacto(ctx, ficha.id, 'COMPLETO');
    const s = await iniciarSesion(ctx, contacto.email);
    const comp = await api.subirComprobante(s, cuotas[0].id, '1000.00');
    await api
      .como(adm)
      .post(`/comprobantes/${comp.id}/rechazar`, { motivo: 'Otro monto' });
    const para = await esperarA(async () => {
      const m = ctx.dobles.notificador.enviados
        .filter(
          (x) =>
            x.tipo === 'COMPROBANTE_RECHAZADO' &&
            x.datos.comprobanteId === comp.id,
        )
        .map((x) => x.para);
      return m.length >= 2 ? m : null;
    });
    expect(para.sort()).toEqual([contacto.email, usuario.email].sort());
  });
});
