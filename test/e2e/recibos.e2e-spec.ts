// T009 (spec 004, RF-5): cada pago validado genera un recibo correlativo, en
// PDF archivado con la plantilla del estudio, no fiscal; no se edita: se anula
// con motivo y se reemite, y el anulado sigue visible.
import { extractText, getDocumentProxy } from 'unpdf';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiCobros } from './apoyo/cobros.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

const textoPdf = async (pdf: Buffer) =>
  (
    await extractText(await getDocumentProxy(new Uint8Array(pdf)), {
      mergePages: true,
    })
  ).text;

describe('Recibos (RF-5)', () => {
  let ctx: Contexto;
  let adm: Sesion;
  let api: ReturnType<typeof apiCobros>;

  const pdfDe = (s: Sesion, reciboId: string) =>
    ctx
      .http()
      .get(`/api/v1/recibos/${reciboId}/pdf`)
      .set(s.auth)
      .buffer(true)
      .parse((res, fin) => {
        const partes: Buffer[] = [];
        res.on('data', (c: Buffer) => partes.push(c));
        res.on('end', () => fin(null, Buffer.concat(partes)));
      });

  const archivado = (reciboId: string) =>
    esperarA(
      async () => {
        const r = await ctx.prisma.recibo.findUniqueOrThrow({
          where: { id: reciboId },
        });
        return r.pdfKey ? r : null;
      },
      { timeoutMs: 30_000 },
    );

  beforeAll(async () => {
    ctx = await crearAppDePrueba({ reales: ['presupuestos', 'clientes'] });
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCobros(ctx, arq);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it('numera correlativo por año, sin repetir (CA-5.1)', async () => {
    const a = await api.aceptada();
    const b = await api.aceptada();
    const r1 = (await api.pagar(adm, a.cliente, a.cuotas[0])).recibo;
    const r2 = (await api.pagar(adm, b.cliente, b.cuotas[0])).recibo;
    const n = (x: string) => Number(x.split('-')[2]);
    expect(r1.numero.slice(0, 9)).toBe(`REC-${new Date().getFullYear()}-`);
    expect(n(r2.numero)).toBeGreaterThan(n(r1.numero));
  });

  it('archiva el PDF con los datos del pago y la leyenda no fiscal; el cliente lo descarga (CA-5.1 a CA-5.3)', async () => {
    const a = await api.aceptada();
    const { recibo } = await api.pagar(adm, a.cliente, a.cuotas[0]);
    const r = await archivado(recibo.id);
    const archivo = await ctx.prisma.archivo.findFirstOrThrow({
      where: { storageKey: r.pdfKey! },
    });
    expect(archivo).toMatchObject({
      entidad: 'recibo',
      entidadId: recibo.id,
      mime: 'application/pdf',
    });

    const res = await pdfDe(a.cliente, recibo.id);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    const texto = await textoPdf(res.body as Buffer);
    expect(texto).toContain(recibo.numero);
    expect(texto).toContain('Transferencia');
    expect(texto).toContain('Al aceptar (seña)');
    expect(texto).toMatch(/1\.000,00/);
    expect(texto).toContain('no válido como factura');
  }, 60_000);

  it('el cliente lista sus recibos y no ve los ajenos', async () => {
    const a = await api.aceptada();
    const b = await api.aceptada();
    const { recibo } = await api.pagar(adm, a.cliente, a.cuotas[0]);
    const ajeno = (await api.pagar(adm, b.cliente, b.cuotas[0])).recibo;
    const res = await api.como(a.cliente).get('/recibos');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const ids = res.body.map((x: { id: string }) => x.id);
    expect(ids).toContain(recibo.id);
    expect(ids).not.toContain(ajeno.id);
    esProblema(
      await api.como(a.cliente).get(`/recibos/${ajeno.id}/pdf`),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('se anula con motivo y se reemite; el anulado queda visible (CA-5.4)', async () => {
    const a = await api.aceptada();
    const { recibo, pago } = await api.pagar(adm, a.cliente, a.cuotas[0]);
    esProblema(
      await api.como(adm).post(`/recibos/${recibo.id}/anular`, {}),
      400,
      'VALIDACION',
    );
    const res = await api.como(adm).post(`/recibos/${recibo.id}/anular`, {
      motivo: 'Nombre del cliente mal cargado',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.anulado).toMatchObject({
      id: recibo.id,
      estado: 'ANULADO',
      motivoAnulacion: 'Nombre del cliente mal cargado',
      reemplazadoPorId: res.body.nuevo.id,
    });
    expect(res.body.nuevo).toMatchObject({
      estado: 'EMITIDO',
      pagoId: pago.id,
    });
    expect(res.body.nuevo.numero).not.toBe(recibo.numero);

    const lista = await api.como(a.cliente).get('/recibos');
    expect(
      lista.body.map((x: { id: string; estado: string }) => [x.id, x.estado]),
    ).toEqual(
      expect.arrayContaining([
        [recibo.id, 'ANULADO'],
        [res.body.nuevo.id, 'EMITIDO'],
      ]),
    );

    // El nuevo dice a cuál reemplaza.
    await archivado(res.body.nuevo.id);
    const texto = await textoPdf(
      (await pdfDe(adm, res.body.nuevo.id)).body as Buffer,
    );
    expect(texto).toContain(`Reemplaza al recibo ${recibo.numero}`);

    esProblema(
      await api
        .como(adm)
        .post(`/recibos/${recibo.id}/anular`, { motivo: 'otra vez' }),
      409,
      'RECIBO_ANULADO',
    );
    const auditado = await ctx.prisma.registroAuditoria.findFirst({
      where: { accion: 'RECIBO_ANULADO', entidadId: recibo.id },
    });
    expect(auditado).not.toBeNull();
  }, 60_000);

  it('solo Administración anula (matriz: comprobantes-recibos APROBAR)', async () => {
    const a = await api.aceptada();
    const { recibo } = await api.pagar(adm, a.cliente, a.cuotas[0]);
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    for (const s of [arq, a.cliente])
      esProblema(
        await api.como(s).post(`/recibos/${recibo.id}/anular`, { motivo: 'x' }),
        403,
        'SIN_PERMISO',
      );
  });
});
