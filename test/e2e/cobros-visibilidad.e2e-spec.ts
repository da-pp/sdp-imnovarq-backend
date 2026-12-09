// T015 (spec 004, RF-1, RF-11): cada ruta de cobros contra los perfiles sin
// acceso (Sistema, diseñador, contratista) y el cliente ajeno.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiCobros } from './apoyo/cobros.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Visibilidad de cobros por perfil', () => {
  let ctx: Contexto;
  let adm: Sesion;
  let api: ReturnType<typeof apiCobros>;
  let datos: Awaited<ReturnType<ReturnType<typeof apiCobros>['aceptada']>> & {
    comprobanteId: string;
    reciboId: string;
  };

  /** Rutas de lectura de un presupuesto aceptado, con su seña pagada. */
  const lecturas = () => [
    `/cuotas/${datos.cuotas[0].id}/datos-transferencia`,
    '/comprobantes',
    `/comprobantes/${datos.comprobanteId}/archivo`,
    '/recibos',
    `/recibos/${datos.reciboId}/pdf`,
    `/estado-de-cuenta?clienteId=${datos.ficha.id}`,
    `/presupuestos/${datos.p.id}/plan-en-curso`,
    `/presupuestos/${datos.p.id}/plan-en-curso/historial`,
    `/presupuestos/${datos.p.id}/ejecutado-vs-pagado`,
    '/morosos',
  ];

  beforeAll(async () => {
    ctx = await crearAppDePrueba({ reales: ['presupuestos', 'clientes'] });
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCobros(ctx, arq);
    const a = await api.aceptada();
    const comp = await api.subirComprobante(
      a.cliente,
      a.cuotas[0].id,
      '1000.00',
    );
    const r = await api.validarCuota(adm, a.cuotas[0].id, {
      montoRecibido: '1000.00',
      comprobantes: [comp.id],
    });
    datos = { ...a, comprobanteId: comp.id, reciboId: r.body.recibo.id };
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it.each(['SISTEMA', 'DISENADOR', 'CONTRATISTA'] as const)(
    '%s no ve ni toca cobros',
    async (perfil) => {
      const s = await sesionComo(ctx, perfil);
      for (const ruta of lecturas())
        esProblema(await api.como(s).get(ruta), 403, 'SIN_PERMISO');
      for (const ruta of [
        `/cuotas/${datos.cuotas[0].id}/validar`,
        `/comprobantes/${datos.comprobanteId}/rechazar`,
        `/recibos/${datos.reciboId}/anular`,
        `/cuotas/${datos.cuotas[0].id}/recordar`,
        '/pagos',
      ])
        esProblema(await api.como(s).post(ruta, {}), 403, 'SIN_PERMISO');
    },
  );

  it('el cliente ve lo suyo y no lo de otro cliente', async () => {
    for (const ruta of lecturas().filter((r) => r !== '/morosos')) {
      const res = await api.como(datos.cliente).get(ruta);
      expect(res.status, `${ruta}: ${JSON.stringify(res.body)}`).toBe(200);
    }
    const otro = await api.aceptada();
    for (const ruta of lecturas().filter(
      (r) => !['/comprobantes', '/recibos', '/morosos'].includes(r),
    ))
      esProblema(await api.como(otro.cliente).get(ruta), 404, 'NO_ENCONTRADO');
    // En las listas, nada ajeno.
    for (const ruta of ['/comprobantes', '/recibos']) {
      const res = await api.como(otro.cliente).get(ruta);
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain(datos.cuotas[0].id);
      expect(JSON.stringify(res.body)).not.toContain(datos.reciboId);
    }
  });
});
