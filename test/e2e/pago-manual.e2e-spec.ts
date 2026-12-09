// T008 (spec 004, RF-4): Administración registra un pago en efectivo o por
// transferencia sin comprobante del cliente; queda validado y con recibo.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiCobros, PLAN_COMPLETO, PNG } from './apoyo/cobros.js';
import { eventosOutbox } from './apoyo/presupuestos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

const PDF = Buffer.from('%PDF-1.4\n%recibo firmado\n');

describe('Pago manual (RF-4)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiCobros>;

  const registrar = (
    s: Sesion,
    campos: Record<string, string>,
    adjunto: { contenido: Buffer; nombre: string; tipo: string } | null = {
      contenido: PDF,
      nombre: 'recibo-firmado.pdf',
      tipo: 'application/pdf',
    },
  ) => {
    let r = ctx.http().post('/api/v1/pagos').set(s.auth);
    for (const [k, v] of Object.entries(campos)) r = r.field(k, v);
    if (adjunto)
      r = r.attach('adjunto', adjunto.contenido, {
        filename: adjunto.nombre,
        contentType: adjunto.tipo,
      });
    return r;
  };

  const campos = (cuotaId: string, extra: Record<string, string> = {}) => ({
    cuotaId,
    monto: '1000.00',
    moneda: 'ARS',
    medio: 'EFECTIVO',
    fechaAcreditacion: '2026-12-08',
    ...extra,
  });

  beforeAll(async () => {
    ctx = await crearAppDePrueba({ reales: ['presupuestos', 'clientes'] });
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCobros(ctx, arq);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it('en efectivo con el recibo firmado: queda pagada, con recibo y avisos (CA-4.1, CA-4.2)', async () => {
    const { p, cuotas, usuario } = await api.aceptada();
    const res = await registrar(adm, campos(cuotas[0].id));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.cuota).toMatchObject({
      id: cuotas[0].id,
      estado: 'PAGADA',
    });
    expect(res.body.pago).toMatchObject({
      medio: 'EFECTIVO',
      monto: '1000.00',
      moneda: 'ARS',
      comprobanteIds: [],
      registradoPorId: adm.usuarioId,
    });
    const adjunto = await ctx.prisma.archivo.findUniqueOrThrow({
      where: { id: res.body.pago.adjuntoId },
    });
    expect(adjunto).toMatchObject({
      entidad: 'cuota',
      mime: 'application/pdf',
    });
    expect(res.body.recibo.numero).toMatch(/^REC-\d{4}-\d{4}$/);
    // Es la seña: también dispara la obra (RF-3).
    expect(
      (await eventosOutbox(ctx, 'cobros.sena-validada')).some(
        (e) => e.presupuestoId === p.id,
      ),
    ).toBe(true);
    await esperarA(async () =>
      ctx.dobles.notificador.enviados.find(
        (m) =>
          m.tipo === 'PAGO_VALIDADO' &&
          m.para === usuario.email &&
          m.datos.cuotaId === cuotas[0].id,
      ),
    );
  });

  it('por transferencia con su comprobante, también desde Vencida', async () => {
    const { cuotas } = await api.aceptada();
    await ctx.prisma.cuota.update({
      where: { id: cuotas[0].id },
      data: { estado: 'VENCIDA' },
    });
    const res = await registrar(
      adm,
      campos(cuotas[0].id, { medio: 'TRANSFERENCIA' }),
      {
        contenido: PNG,
        nombre: 'transferencia.png',
        tipo: 'image/png',
      },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.pago.medio).toBe('TRANSFERENCIA');
  });

  it('con un comprobante en validación, el pago manual lo cierra con motivo (T033)', async () => {
    const { cuotas, cliente } = await api.aceptada();
    const comp = await api.subirComprobante(cliente, cuotas[0].id, '1000.00');
    const res = await registrar(adm, campos(cuotas[0].id));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const c = await ctx.prisma.comprobante.findUniqueOrThrow({
      where: { id: comp.id },
    });
    expect(c).toMatchObject({
      estado: 'RECHAZADO',
      revisadoPorId: adm.usuarioId,
    });
    expect(c.motivoRechazo).toMatch(/ya quedó pagada/);
    const panel = await api.como(adm).get('/comprobantes?estado=SUBIDO');
    expect(panel.body.some((x: { id: string }) => x.id === comp.id)).toBe(
      false,
    );
  });

  it('no acepta menos que el total ni otra moneda', async () => {
    const { cuotas } = await api.aceptada();
    esProblema(
      await registrar(adm, campos(cuotas[0].id, { monto: '999.99' })),
      409,
      'MONTO_INSUFICIENTE',
    );
    esProblema(
      await registrar(adm, campos(cuotas[0].id, { moneda: 'USD' })),
      400,
      'VALIDACION',
    );
  });

  it('exige el adjunto, imagen o PDF (CA-4.1)', async () => {
    const { cuotas } = await api.aceptada();
    esProblema(
      await registrar(adm, campos(cuotas[0].id), null),
      400,
      'ARCHIVO_INVALIDO',
    );
    esProblema(
      await registrar(adm, campos(cuotas[0].id), {
        contenido: Buffer.from('texto'),
        nombre: 'x.pdf',
        tipo: 'application/pdf',
      }),
      400,
      'ARCHIVO_INVALIDO',
    );
  });

  it('una cuota programada o ya pagada no se paga', async () => {
    const { cuotas } = await api.aceptada(PLAN_COMPLETO);
    esProblema(
      await registrar(adm, campos(cuotas[1].id, { monto: '200.00' })),
      409,
      'CUOTA_NO_HABILITADA',
    );
    await registrar(adm, campos(cuotas[0].id, { monto: '400.00' }));
    esProblema(
      await registrar(adm, campos(cuotas[0].id, { monto: '400.00' })),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('el reintento con el mismo id devuelve el mismo pago (200)', async () => {
    const { cuotas } = await api.aceptada();
    const datos = campos(cuotas[0].id, { id: randomUUID() });
    const r1 = await registrar(adm, datos);
    const r2 = await registrar(adm, datos);
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    expect(r2.status, JSON.stringify(r2.body)).toBe(200);
    expect(r2.body.pago.id).toBe(r1.body.pago.id);
    expect(
      await ctx.prisma.pago.count({ where: { cuotaId: cuotas[0].id } }),
    ).toBe(1);
  });

  it('solo Administración (matriz: comprobantes-recibos APROBAR)', async () => {
    const { cuotas, cliente } = await api.aceptada();
    for (const s of [arq, cliente])
      esProblema(await registrar(s, campos(cuotas[0].id)), 403, 'SIN_PERMISO');
  });
});
