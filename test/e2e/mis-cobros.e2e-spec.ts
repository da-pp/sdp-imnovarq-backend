// Spec 010, T014: mis cobros del contratista (RF-10, CA-10.1): por tarea,
// aprobado, anticipos, pagado y saldo, con sus anticipos y pagos; nada de otro.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import { DATOS_LEGAJO } from './apoyo/legajos.js';
import { apiPagosContratistas } from './apoyo/pagos-contratistas.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTareas } from './apoyo/tareas.js';

describe('Mis cobros (RF-10)', () => {
  let ctx: Contexto;
  let adm: Sesion;
  let arq: Sesion;
  let api: ReturnType<typeof apiPagosContratistas>;
  let obra: { id: string; nombre: string };

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiPagosContratistas(ctx, adm);
    obra = (await apiTareas(ctx, arq, adm).obraConCronograma()).obra;
  });
  afterAll(() => ctx?.cerrar());

  const contratista = async () => {
    const usuario = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    return { usuario, sesion: await iniciarSesion(ctx, usuario.email) };
  };
  const hace = (minutos: number) => new Date(Date.now() - minutos * 60_000);

  it('por tarea: aprobado, anticipos, pagado y saldo; anticipos y pagos con comprobante (CA-10.1)', async () => {
    const c = await contratista();
    const t1 = await api.tareaAprobada(obra.id, c.usuario.id, '1000.00', {
      aprobadaEn: hace(30),
    });
    const t2 = await api.tareaAprobada(obra.id, c.usuario.id, '500.00', {
      aprobadaEn: hace(20),
    });
    const t3 = await api.tareaAprobada(obra.id, c.usuario.id, '800.00', {
      aprobadaEn: hace(10),
    });
    const a1 = await api.anticipo({
      contratistaId: c.usuario.id,
      obraId: obra.id,
      tareaId: t1.id,
      monto: '400.00',
    });
    const a3 = await api.anticipo({
      contratistaId: c.usuario.id,
      obraId: obra.id,
      tareaId: t3.id,
      monto: '300.00',
    });
    const cuerpo = api.cuerpoPago({
      contratistaId: c.usuario.id,
      tareaIds: [t1.id, t2.id],
      descuentos: [{ anticipoId: a1.id, monto: '400.00' }],
      comprobanteId: await api.subirComprobante(c.usuario.id),
    });
    const p = await api.pagar(cuerpo);
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    expect(p.body.monto).toBe('1100.00');

    const r = await api.get('/mis-cobros', c.sesion);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const porTarea = Object.fromEntries(
      r.body.tareas.map((t: { tareaId: string }) => [t.tareaId, t]),
    );
    expect(Object.keys(porTarea).sort()).toEqual([t1.id, t2.id, t3.id].sort());
    expect(porTarea[t1.id]).toEqual({
      tareaId: t1.id,
      titulo: t1.titulo,
      obra: { id: obra.id, nombre: obra.nombre },
      estado: 'PAGADA',
      aprobado: '1000.00',
      anticipos: '400.00',
      pagado: '600.00',
      saldo: '0.00',
      pagoId: cuerpo.id,
    });
    expect(porTarea[t2.id]).toMatchObject({
      estado: 'PAGADA',
      aprobado: '500.00',
      anticipos: '0.00',
      pagado: '500.00',
      saldo: '0.00',
      pagoId: cuerpo.id,
    });
    expect(porTarea[t3.id]).toMatchObject({
      estado: 'APROBADA',
      aprobado: '800.00',
      anticipos: '300.00',
      pagado: '0.00',
      saldo: '500.00',
      pagoId: null,
    });
    expect(
      r.body.anticipos.map((a: { id: string; saldo: string }) => [
        a.id,
        a.saldo,
      ]),
    ).toEqual(
      expect.arrayContaining([
        [a1.id, '0.00'],
        [a3.id, '300.00'],
      ]),
    );
    expect(r.body.anticipos).toHaveLength(2);
    expect(r.body.pagos).toEqual([
      expect.objectContaining({
        id: cuerpo.id,
        monto: '1100.00',
        totalTareas: '1500.00',
        totalDescontado: '400.00',
        tieneComprobante: true,
      }),
    ]);
    // Regla 6 y regla 5: sin moneda ni CBU.
    const texto = JSON.stringify(r.body);
    expect(texto).not.toMatch(/moneda|cbu|alias/i);
    expect(texto).not.toContain(DATOS_LEGAJO.cbu);

    // Sus comprobantes los descarga.
    for (const ruta of [
      `/pagos-contratistas/${cuerpo.id}/comprobante`,
      `/anticipos/${a1.id}/comprobante`,
    ]) {
      const f = await api.get(ruta, c.sesion);
      expect(f.status, f.text).toBe(200);
    }
  });

  it('no ve lo de otro contratista; solo el contratista tiene mis cobros', async () => {
    const c = await contratista();
    const otro = await contratista();
    const t = await api.tareaAprobada(obra.id, c.usuario.id, '200.00');
    const an = await api.anticipo({
      contratistaId: c.usuario.id,
      obraId: obra.id,
      monto: '50.00',
    });
    const cuerpo = api.cuerpoPago({
      contratistaId: c.usuario.id,
      tareaIds: [t.id],
      comprobanteId: await api.subirComprobante(c.usuario.id),
    });
    expect((await api.pagar(cuerpo)).status).toBe(201);

    const r = await api.get('/mis-cobros', otro.sesion);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({ tareas: [], anticipos: [], pagos: [] });
    for (const ruta of [
      `/pagos-contratistas/${cuerpo.id}/comprobante`,
      `/anticipos/${an.id}/comprobante`,
    ])
      esProblema(await api.get(ruta, otro.sesion), 404, 'NO_ENCONTRADO');
    for (const s of [adm, arq])
      esProblema(await api.get('/mis-cobros', s), 403, 'SIN_PERMISO');
  });
});
