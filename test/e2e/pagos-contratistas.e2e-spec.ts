// Spec 010, T014: pagos de tareas aprobadas y anticipos (RF-8, RF-9, regla 2,
// regla 6; H18 a H21). Las tareas aprobadas se arman en la base, salvo el
// recorrido de la regla 2, que pasa por la aprobación real de la Arquitecta.
import { randomUUID } from 'node:crypto';
import { ArchivosService } from '../../src/modules/archivos/archivos.service.js';
import { EVENTOS_PAGOS_CONTRATISTAS } from '../../src/modules/pagos-contratistas/eventos.js';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import { DATOS_LEGAJO, diaArgentina } from './apoyo/legajos.js';
import {
  apiPagosContratistas,
  ENTIDAD_COMPROBANTE,
} from './apoyo/pagos-contratistas.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTareas } from './apoyo/tareas.js';

const NUEVO_CBU = '0170099240000001234563';

describe('Pagos a contratistas y anticipos (RF-8, RF-9)', () => {
  let ctx: Contexto;
  let adm: Sesion;
  let arq: Sesion;
  let api: ReturnType<typeof apiPagosContratistas>;
  let tareas: ReturnType<typeof apiTareas>;
  let obraA: { id: string; nombre: string };
  let obraB: { id: string; nombre: string };

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiPagosContratistas(ctx, adm);
    tareas = apiTareas(ctx, arq, adm);
    obraA = (await tareas.obraConCronograma()).obra;
    obraB = (await tareas.obraConCronograma()).obra;
  });
  afterAll(() => ctx?.cerrar());

  const contratista = async () => {
    const usuario = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    return { usuario, sesion: await iniciarSesion(ctx, usuario.email) };
  };
  const aPagarDe = (contratistaId: string, s: Sesion = adm) =>
    api.get(`/pagos-contratistas/a-pagar?contratistaId=${contratistaId}`, s);
  const hace = (minutos: number) => new Date(Date.now() - minutos * 60_000);

  it('a pagar agrupa por contratista con monto, obra, anticipos y la cuenta confirmada (CA-8.1, CA-4.2)', async () => {
    const c = await contratista();
    const t1 = await api.tareaAprobada(obraA.id, c.usuario.id, '1000.00', {
      aprobadaEn: hace(10),
    });
    const t2 = await api.tareaAprobada(obraB.id, c.usuario.id, '500.50');
    const an = await api.anticipo({
      contratistaId: c.usuario.id,
      obraId: obraA.id,
      tareaId: t1.id,
      monto: '300.00',
    });

    const r = await aPagarDe(c.usuario.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual([
      {
        contratista: {
          id: c.usuario.id,
          nombre: c.usuario.nombre,
          apellido: c.usuario.apellido,
          estado: 'ACTIVA',
        },
        cuenta: {
          banco: DATOS_LEGAJO.banco,
          cbu: DATOS_LEGAJO.cbu,
          alias: null,
          cambioPendiente: false,
        },
        tareas: [
          expect.objectContaining({
            tareaId: t1.id,
            titulo: t1.titulo,
            obra: { id: obraA.id, nombre: obraA.nombre },
            monto: '1000.00',
          }),
          expect.objectContaining({ tareaId: t2.id, monto: '500.50' }),
        ],
        total: '1500.50',
        anticipos: [
          expect.objectContaining({
            id: an.id,
            obra: { id: obraA.id, nombre: obraA.nombre },
            tarea: { id: t1.id, titulo: t1.titulo },
            monto: '300.00',
            saldo: '300.00',
          }),
        ],
      },
    ]);

    // Con un cambio de CBU pendiente, sigue la cuenta confirmada (CA-4.2).
    const p = await api.post(
      '/mi-legajo/cambios-cbu',
      { id: randomUUID(), cbu: NUEVO_CBU },
      c.sesion,
    );
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    const otra = await aPagarDe(c.usuario.id);
    expect(otra.body[0].cuenta).toEqual({
      banco: DATOS_LEGAJO.banco,
      cbu: DATOS_LEGAJO.cbu,
      alias: null,
      cambioPendiente: true,
    });

    // Solo Administración (la Arquitecta sigue con /tareas/a-pagar).
    esProblema(await aPagarDe(c.usuario.id, arq), 403, 'SIN_PERMISO');
    esProblema(await aPagarDe(c.usuario.id, c.sesion), 403, 'SIN_PERMISO');
  });

  it('paga con descuentos y comprobante: tareas Pagada, reparto por tarea, saldo restante, auditoría, evento y email (CA-8.2, CA-8.3, CA-9.2, H18)', async () => {
    const c = await contratista();
    const t1 = await api.tareaAprobada(obraA.id, c.usuario.id, '1000.00', {
      aprobadaEn: hace(20),
    });
    const t2 = await api.tareaAprobada(obraA.id, c.usuario.id, '500.00', {
      aprobadaEn: hace(10),
    });
    const a1 = await api.anticipo({
      contratistaId: c.usuario.id,
      obraId: obraA.id,
      tareaId: t1.id,
      monto: '400.00',
    });
    const a2 = await api.anticipo({
      contratistaId: c.usuario.id,
      obraId: obraA.id,
      monto: '800.00',
    });

    // Propuesta: primero el anticipo de la tarea, después el de la obra (CA-9.2).
    const prop = await api.post(
      '/pagos-contratistas/propuesta',
      { contratistaId: c.usuario.id, tareaIds: [t1.id, t2.id] },
      adm,
    );
    expect(prop.status, JSON.stringify(prop.body)).toBe(200);
    expect(prop.body).toEqual({
      totalTareas: '1500.00',
      descuentos: [
        { anticipoId: a1.id, monto: '400.00', saldo: '400.00' },
        { anticipoId: a2.id, monto: '800.00', saldo: '800.00' },
      ],
      monto: '300.00',
    });

    // Administración ajusta: del segundo anticipo descuenta 600.
    const comprobanteId = await api.subirComprobante(c.usuario.id);
    expect(
      await ctx.app
        .get(ArchivosService)
        .carpetaDe(ENTIDAD_COMPROBANTE, c.usuario.id),
    ).toBe('pagos-contratistas');
    const cuerpo = api.cuerpoPago({
      contratistaId: c.usuario.id,
      tareaIds: [t2.id, t1.id],
      descuentos: [
        { anticipoId: a1.id, monto: '400.00' },
        { anticipoId: a2.id, monto: '600' },
      ],
      comprobanteId,
    });
    const r = await api.pagar(cuerpo);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({
      id: cuerpo.id,
      contratista: { id: c.usuario.id },
      totalTareas: '1500.00',
      totalDescontado: '1000.00',
      monto: '500.00',
      medio: 'TRANSFERENCIA',
      fecha: diaArgentina(),
      tieneComprobante: true,
      cuentaDestino: { cbu: DATOS_LEGAJO.cbu, alias: null },
      registradoPor: adm.usuarioId,
    });
    expect(r.body.tareas).toEqual([
      expect.objectContaining({
        tareaId: t1.id,
        monto: '1000.00',
        descontado: '1000.00',
      }),
      expect.objectContaining({
        tareaId: t2.id,
        monto: '500.00',
        descontado: '0.00',
      }),
    ]);
    // H18: cada anticipo, primero a su tarea y después a las de su obra.
    expect(r.body.descuentos).toEqual(
      expect.arrayContaining([
        { anticipoId: a1.id, tareaId: t1.id, monto: '400.00' },
        { anticipoId: a2.id, tareaId: t1.id, monto: '600.00' },
      ]),
    );
    expect(r.body.descuentos).toHaveLength(2);
    // Regla 6: solo pesos, sin campo moneda.
    expect(JSON.stringify(r.body)).not.toMatch(/moneda/i);

    for (const id of [t1.id, t2.id]) {
      const t = await ctx.prisma.tarea.findUniqueOrThrow({ where: { id } });
      expect(t.estado).toBe('PAGADA');
      expect(t.pagadaEn).not.toBeNull();
    }
    const saldos = await ctx.prisma.anticipo.findMany({
      where: { id: { in: [a1.id, a2.id] } },
    });
    expect(
      Object.fromEntries(saldos.map((a) => [a.id, a.saldo.toFixed(2)])),
    ).toEqual({ [a1.id]: '0.00', [a2.id]: '200.00' });

    // El saldo restante queda pendiente para el próximo pago.
    const pendientes = await api.get(
      `/anticipos?contratistaId=${c.usuario.id}&pendientes=true`,
      adm,
    );
    expect(pendientes.status, JSON.stringify(pendientes.body)).toBe(200);
    expect(pendientes.body).toEqual([
      expect.objectContaining({ id: a2.id, monto: '800.00', saldo: '200.00' }),
    ]);
    expect((await aPagarDe(c.usuario.id)).body).toEqual([]);

    // Auditoría sin CBU.
    const audit = await ctx.prisma.registroAuditoria.findFirstOrThrow({
      where: { accion: 'PAGO_CONTRATISTA_REGISTRADO', entidadId: cuerpo.id },
    });
    expect(audit.detalle).toMatchObject({
      contratistaId: c.usuario.id,
      monto: '500.00',
    });
    expect(JSON.stringify(audit.detalle)).not.toContain(DATOS_LEGAJO.cbu);

    // Evento con ids y email al contratista, sin CBU (CA-8.3).
    await esperarA(async () =>
      ctx.publicados.find(
        (e) =>
          e.topic === EVENTOS_PAGOS_CONTRATISTAS.pagoRegistrado &&
          (e.payload as { pagoId: string }).pagoId === cuerpo.id,
      ),
    );
    expect(
      ctx.publicados.find(
        (e) => (e.payload as { pagoId?: string }).pagoId === cuerpo.id,
      )?.payload,
    ).toEqual({ pagoId: cuerpo.id, contratistaId: c.usuario.id });
    const mail = await esperarA(async () =>
      ctx.dobles.notificador
        .de(c.usuario.email, 'PAGO_CONTRATISTA_REGISTRADO')
        .at(-1),
    );
    expect(mail.datos).toMatchObject({
      pagoId: cuerpo.id,
      monto: '500.00',
      medio: 'TRANSFERENCIA',
      fecha: diaArgentina(),
      tareas: expect.arrayContaining([t1.titulo, t2.titulo]),
    });
    expect(JSON.stringify(mail.datos)).not.toContain(DATOS_LEGAJO.cbu);

    // Lectura: la Arquitecta sin la cuenta de destino; el comprobante lo ven Adm, Arq y el titular.
    const deArq = await api.get(`/pagos-contratistas/${cuerpo.id}`, arq);
    expect(deArq.status, JSON.stringify(deArq.body)).toBe(200);
    expect(deArq.body).not.toHaveProperty('cuentaDestino');
    expect(JSON.stringify(deArq.body)).not.toContain(DATOS_LEGAJO.cbu);
    const lista = await api.get(
      `/pagos-contratistas?contratistaId=${c.usuario.id}`,
      arq,
    );
    expect(lista.status, JSON.stringify(lista.body)).toBe(200);
    expect(lista.body.map((p: { id: string }) => p.id)).toEqual([cuerpo.id]);
    expect(JSON.stringify(lista.body)).not.toContain(DATOS_LEGAJO.cbu);
    const deAdm = await api.get(`/pagos-contratistas/${cuerpo.id}`, adm);
    expect(deAdm.body.cuentaDestino).toEqual({
      cbu: DATOS_LEGAJO.cbu,
      alias: null,
    });
    for (const s of [adm, arq, c.sesion]) {
      const f = await api.get(
        `/pagos-contratistas/${cuerpo.id}/comprobante`,
        s,
      );
      expect(f.status, f.text).toBe(200);
      expect(f.headers['content-type']).toMatch(/application\/pdf/);
    }
    const otro = await contratista();
    esProblema(
      await api.get(
        `/pagos-contratistas/${cuerpo.id}/comprobante`,
        otro.sesion,
      ),
      404,
      'NO_ENCONTRADO',
    );
    esProblema(
      await api.get(`/pagos-contratistas/${cuerpo.id}`, c.sesion),
      403,
      'SIN_PERMISO',
    );
  });

  it('sin comprobante da 422; con monto 0 no lo exige y el efectivo no copia la cuenta (CA-8.2, H21)', async () => {
    const c = await contratista();
    const t = await api.tareaAprobada(obraA.id, c.usuario.id, '700.00');
    esProblema(
      await api.pagar(
        api.cuerpoPago({ contratistaId: c.usuario.id, tareaIds: [t.id] }),
      ),
      422,
      'COMPROBANTE_REQUERIDO',
    );
    expect(
      (await ctx.prisma.tarea.findUniqueOrThrow({ where: { id: t.id } }))
        .estado,
    ).toBe('APROBADA');

    const an = await api.anticipo({
      contratistaId: c.usuario.id,
      obraId: obraA.id,
      tareaId: t.id,
      monto: '700.00',
    });
    const r = await api.pagar(
      api.cuerpoPago({
        contratistaId: c.usuario.id,
        tareaIds: [t.id],
        descuentos: [{ anticipoId: an.id, monto: '700.00' }],
        medio: 'EFECTIVO',
      }),
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({
      monto: '0.00',
      totalDescontado: '700.00',
      tieneComprobante: false,
      cuentaDestino: null,
    });
  });

  it('una tarea sin monto al contratista no se paga como $0 (T033)', async () => {
    const c = await contratista();
    const t = await api.tareaAprobada(obraA.id, c.usuario.id, '0.00');
    esProblema(
      await api.post(
        '/pagos-contratistas/propuesta',
        {
          contratistaId: c.usuario.id,
          tareaIds: [t.id],
        },
        adm,
      ),
      400,
      'VALIDACION',
    );
    esProblema(
      await api.pagar(
        api.cuerpoPago({
          contratistaId: c.usuario.id,
          tareaIds: [t.id],
          medio: 'EFECTIVO',
        }),
      ),
      400,
      'VALIDACION',
    );
    expect(
      (await ctx.prisma.tarea.findUniqueOrThrow({ where: { id: t.id } }))
        .estado,
    ).toBe('APROBADA');
  });

  it('pagar dos veces da 409; el reintento con el mismo id da 200; otro cuerpo con ese id, 409 ID_EN_USO (CA-8.4)', async () => {
    const c = await contratista();
    const t = await api.tareaAprobada(obraA.id, c.usuario.id, '250.00');
    const cuerpo = api.cuerpoPago({
      contratistaId: c.usuario.id,
      tareaIds: [t.id],
      comprobanteId: await api.subirComprobante(c.usuario.id),
    });
    const r1 = await api.pagar(cuerpo);
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    const r2 = await api.pagar(cuerpo);
    expect(r2.status, JSON.stringify(r2.body)).toBe(200);
    expect(r2.body.id).toBe(cuerpo.id);
    esProblema(
      await api.pagar({ ...cuerpo, medio: 'EFECTIVO' }),
      409,
      'ID_EN_USO',
    );
    esProblema(
      await api.pagar(
        api.cuerpoPago({
          contratistaId: c.usuario.id,
          tareaIds: [t.id],
          comprobanteId: await api.subirComprobante(c.usuario.id),
        }),
      ),
      409,
      'TRANSICION_INVALIDA',
    );
    expect(
      await ctx.prisma.pagoContratistaTarea.count({ where: { tareaId: t.id } }),
    ).toBe(1);
    // Un solo pago registrado.
    expect(
      await ctx.prisma.pagoContratista.count({
        where: { contratistaId: c.usuario.id },
      }),
    ).toBe(1);
  });

  it('dos pagos simultáneos dejan uno solo; el mismo anticipo no se descuenta dos veces (CA-8.4)', async () => {
    const c = await contratista();
    const t = await api.tareaAprobada(obraA.id, c.usuario.id, '900.00');
    const pedidos = await Promise.all(
      [1, 2].map(async () =>
        api.cuerpoPago({
          contratistaId: c.usuario.id,
          tareaIds: [t.id],
          comprobanteId: await api.subirComprobante(c.usuario.id),
        }),
      ),
    );
    const rs = await Promise.all(pedidos.map((p) => api.pagar(p)));
    expect(rs.map((r) => r.status).sort((x, y) => x - y)).toEqual([201, 409]);
    expect(
      await ctx.prisma.pagoContratistaTarea.count({ where: { tareaId: t.id } }),
    ).toBe(1);

    // Dos pagos de tareas distintas con todo el saldo del mismo anticipo.
    const ta = await api.tareaAprobada(obraA.id, c.usuario.id, '500.00');
    const tb = await api.tareaAprobada(obraA.id, c.usuario.id, '500.00');
    const an = await api.anticipo({
      contratistaId: c.usuario.id,
      obraId: obraA.id,
      monto: '300.00',
    });
    const dos = await Promise.all(
      [ta, tb].map(async (tarea) =>
        api.cuerpoPago({
          contratistaId: c.usuario.id,
          tareaIds: [tarea.id],
          descuentos: [{ anticipoId: an.id, monto: '300.00' }],
          comprobanteId: await api.subirComprobante(c.usuario.id),
        }),
      ),
    );
    const rd = await Promise.all(dos.map((p) => api.pagar(p)));
    expect(rd.map((r) => r.status).sort((x, y) => x - y)).toEqual([201, 422]);
    const perdedor = rd.find((r) => r.status === 422)!;
    expect(perdedor.body).toMatchObject({
      codigo: 'DESCUENTO_INVALIDO',
      detalle: { anticipoId: an.id, motivo: 'EXCEDE_SALDO' },
    });
    expect(
      (
        await ctx.prisma.anticipo.findUniqueOrThrow({ where: { id: an.id } })
      ).saldo.toFixed(2),
    ).toBe('0.00');
  });

  it('regla 2: una tarea En revisión da 409; aprobada por la Arquitecta, se paga', async () => {
    const o = await tareas.obraEnRevision();
    const c = o.contratista;
    const cuerpo = () =>
      api.cuerpoPago({
        contratistaId: c.usuarioId,
        tareaIds: [o.tareaId],
        descuentos: [],
      });
    const conComprobante = async () => ({
      ...cuerpo(),
      comprobanteId: await api.subirComprobante(c.usuarioId),
    });
    esProblema(
      await api.pagar(await conComprobante()),
      409,
      'TRANSICION_INVALIDA',
    );
    const a = await tareas.accion(o.tareaId, 'aprobar', arq, {
      publicar: [o.fotoIds[0]],
      calificacion: tareas.calificacion,
    });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    const r = await api.pagar(await conComprobante());
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.monto).toBe('600.00');
  });

  it('valida contratista, descuentos, fecha, comprobante y montos parciales (regla 6)', async () => {
    const c = await contratista();
    const otro = await contratista();
    const t = await api.tareaAprobada(obraA.id, c.usuario.id, '400.00');
    const ajena = await api.tareaAprobada(obraA.id, otro.usuario.id, '100.00');
    const an = await api.anticipo({
      contratistaId: c.usuario.id,
      obraId: obraA.id,
      monto: '100.00',
    });
    const anAjeno = await api.anticipo({
      contratistaId: otro.usuario.id,
      obraId: obraA.id,
      monto: '100.00',
    });
    const comprobanteId = await api.subirComprobante(c.usuario.id);
    const base = (extra: object = {}) => ({
      ...api.cuerpoPago({
        contratistaId: c.usuario.id,
        tareaIds: [t.id],
        comprobanteId,
      }),
      ...extra,
    });

    esProblema(
      await api.pagar(base({ tareaIds: [t.id, ajena.id] })),
      422,
      'TAREAS_DE_OTRO_CONTRATISTA',
    );
    const excede = await api.pagar(
      base({ descuentos: [{ anticipoId: an.id, monto: '150.00' }] }),
    );
    esProblema(excede, 422, 'DESCUENTO_INVALIDO');
    expect(excede.body.detalle).toEqual({
      anticipoId: an.id,
      motivo: 'EXCEDE_SALDO',
    });
    const deOtro = await api.pagar(
      base({ descuentos: [{ anticipoId: anAjeno.id, monto: '10.00' }] }),
    );
    esProblema(deOtro, 422, 'DESCUENTO_INVALIDO');
    expect(deOtro.body.detalle).toEqual({
      anticipoId: anAjeno.id,
      motivo: 'DE_OTRO_CONTRATISTA',
    });
    // Excede el total: una tarea chica con un anticipo grande.
    const chica = await api.tareaAprobada(obraA.id, c.usuario.id, '50.00');
    const total = await api.pagar(
      base({
        tareaIds: [chica.id],
        descuentos: [{ anticipoId: an.id, monto: '60.00' }],
      }),
    );
    esProblema(total, 422, 'DESCUENTO_INVALIDO');
    expect(total.body.detalle).toEqual({
      anticipoId: an.id,
      motivo: 'EXCEDE_TOTAL',
    });

    esProblema(
      await api.pagar(base({ fecha: diaArgentina(2) })),
      400,
      'VALIDACION',
    );
    // Sin montos por tarea ni moneda: la tarea se paga entera (CA-8.4, regla 6).
    esProblema(await api.pagar(base({ monto: '200.00' })), 400, 'VALIDACION');
    esProblema(await api.pagar(base({ moneda: 'USD' })), 400, 'VALIDACION');
    esProblema(
      await api.pagar(base({ tareaIds: [{ id: t.id, monto: '200.00' }] })),
      400,
      'VALIDACION',
    );
    // Comprobante subido para otro contratista.
    esProblema(
      await api.pagar(
        base({ comprobanteId: await api.subirComprobante(otro.usuario.id) }),
      ),
      422,
      'COMPROBANTE_INVALIDO',
    );
    // Solo Administración registra.
    esProblema(await api.pagar(base(), arq), 403, 'SIN_PERMISO');
    esProblema(await api.pagar(base(), c.sesion), 403, 'SIN_PERMISO');
    // Nada quedó registrado y la tarea sigue Aprobada.
    expect(
      (await ctx.prisma.tarea.findUniqueOrThrow({ where: { id: t.id } }))
        .estado,
    ).toBe('APROBADA');
    expect(
      (
        await ctx.prisma.anticipo.findUniqueOrThrow({ where: { id: an.id } })
      ).saldo.toFixed(2),
    ).toBe('100.00');
  });

  it('a un contratista dado de baja se le paga igual y recibe el email (CA-8.5)', async () => {
    const c = await contratista();
    const t = await api.tareaAprobada(obraA.id, c.usuario.id, '320.00');
    await ctx.prisma.usuario.update({
      where: { id: c.usuario.id },
      data: { estado: 'BAJA' },
    });
    const a = await aPagarDe(c.usuario.id);
    expect(a.body[0].contratista.estado).toBe('BAJA');
    const cuerpo = api.cuerpoPago({
      contratistaId: c.usuario.id,
      tareaIds: [t.id],
      comprobanteId: await api.subirComprobante(c.usuario.id),
    });
    const r = await api.pagar(cuerpo);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    await esperarA(async () =>
      ctx.dobles.notificador
        .de(c.usuario.email, 'PAGO_CONTRATISTA_REGISTRADO')
        .find((m) => m.datos.pagoId === cuerpo.id),
    );
  });

  it('las tareas aprobadas de una obra cancelada se pagan (H19)', async () => {
    const c = await contratista();
    const { obra } = await tareas.obraConCronograma();
    const t = await api.tareaAprobada(obra.id, c.usuario.id, '150.00');
    await ctx.prisma.obra.update({
      where: { id: obra.id },
      data: { estado: 'CANCELADA' },
    });
    const r = await api.pagar(
      api.cuerpoPago({
        contratistaId: c.usuario.id,
        tareaIds: [t.id],
        comprobanteId: await api.subirComprobante(c.usuario.id),
      }),
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  });

  it('anticipo vinculado a una obra o a una tarea, con comprobante y sus validaciones (CA-9.1)', async () => {
    const c = await contratista();
    const t = await api.tareaAprobada(obraA.id, c.usuario.id, '1000.00');
    const pagada = await api.tareaAprobada(obraA.id, c.usuario.id, '10.00', {
      estado: 'PAGADA',
    });
    const enOtraObra = await api.tareaAprobada(obraB.id, c.usuario.id, '10.00');
    const comprobanteId = await api.subirComprobante(c.usuario.id);
    const cuerpo = {
      id: randomUUID(),
      contratistaId: c.usuario.id,
      obraId: obraA.id,
      monto: '250.00',
      medio: 'EFECTIVO',
      fecha: diaArgentina(),
      comprobanteId,
      nota: 'Para materiales menores',
    };
    const r = await api.post('/anticipos', cuerpo, adm);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({
      id: cuerpo.id,
      contratista: { id: c.usuario.id },
      obra: { id: obraA.id, nombre: obraA.nombre },
      tarea: null,
      monto: '250.00',
      saldo: '250.00',
      medio: 'EFECTIVO',
      fecha: diaArgentina(),
      nota: 'Para materiales menores',
      tieneComprobante: true,
    });
    expect(JSON.stringify(r.body)).not.toMatch(/moneda/i);
    const otra = await api.post('/anticipos', cuerpo, adm);
    expect(otra.status, JSON.stringify(otra.body)).toBe(200);
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: { accion: 'ANTICIPO_REGISTRADO', entidadId: cuerpo.id },
      }),
    ).toBe(1);

    const conTarea = await api.registrarAnticipo({
      contratistaId: c.usuario.id,
      obraId: obraA.id,
      tareaId: t.id,
      monto: '100.00',
    });
    expect(conTarea.status, JSON.stringify(conTarea.body)).toBe(201);
    expect(conTarea.body.tarea).toEqual({ id: t.id, titulo: t.titulo });

    // La tarea tiene que ser de esa obra, suya y no Pagada ni Cancelada.
    for (const tareaId of [enOtraObra.id, pagada.id])
      esProblema(
        await api.registrarAnticipo({
          contratistaId: c.usuario.id,
          obraId: obraA.id,
          tareaId,
          monto: '10.00',
        }),
        400,
        'VALIDACION',
      );
    // La obra tiene que tener alguna tarea suya.
    const sinTareas = await contratista();
    esProblema(
      await api.registrarAnticipo({
        contratistaId: sinTareas.usuario.id,
        obraId: obraA.id,
        monto: '10.00',
      }),
      400,
      'VALIDACION',
    );
    // Comprobante obligatorio, monto positivo, fecha no futura.
    const { comprobanteId: _sin, ...sinComprobante } = cuerpo;
    esProblema(
      await api.post(
        '/anticipos',
        { ...sinComprobante, id: randomUUID() },
        adm,
      ),
      400,
      'VALIDACION',
    );
    for (const extra of [{ monto: '0' }, { fecha: diaArgentina(3) }])
      esProblema(
        await api.registrarAnticipo({
          contratistaId: c.usuario.id,
          obraId: obraA.id,
          monto: '10.00',
          ...extra,
        }),
        400,
        'VALIDACION',
      );
    // Un comprobante ya usado no se reutiliza.
    esProblema(
      await api.registrarAnticipo({
        contratistaId: c.usuario.id,
        obraId: obraA.id,
        monto: '10.00',
        comprobanteId,
      }),
      422,
      'COMPROBANTE_INVALIDO',
    );

    // Lectura: Adm y Arq; el comprobante también el titular.
    const lista = await api.get(
      `/anticipos?contratistaId=${c.usuario.id}`,
      arq,
    );
    expect(lista.status, JSON.stringify(lista.body)).toBe(200);
    expect(
      lista.body
        .map((a: { id: string }) => a.id)
        .sort((x: string, y: string) => x.localeCompare(y)),
    ).toEqual([cuerpo.id, conTarea.body.id].sort((x, y) => x.localeCompare(y)));
    esProblema(await api.get('/anticipos', c.sesion), 403, 'SIN_PERMISO');
    esProblema(
      await api.registrarAnticipo({
        contratistaId: c.usuario.id,
        obraId: obraA.id,
        monto: '10.00',
        comprobanteId: randomUUID(),
      }),
      422,
      'COMPROBANTE_INVALIDO',
    );
    esProblema(
      await api.post('/anticipos', { ...cuerpo, id: randomUUID() }, arq),
      403,
      'SIN_PERMISO',
    );
    for (const s of [adm, arq, c.sesion]) {
      const f = await api.get(`/anticipos/${cuerpo.id}/comprobante`, s);
      expect(f.status, f.text).toBe(200);
    }
    const ajeno = await contratista();
    esProblema(
      await api.get(`/anticipos/${cuerpo.id}/comprobante`, ajeno.sesion),
      404,
      'NO_ENCONTRADO',
    );
  });
});
