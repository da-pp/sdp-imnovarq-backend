// T048 (spec 003, H14): con IVA discriminado (D-004), el total lo suma sobre
// subtotal más imprevistos, el margen no lo cuenta y el plan y el link
// trabajan con el total con IVA (RF-8, RF-10).
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { apiPresupuestos } from './apoyo/presupuestos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Presupuesto con IVA discriminado (D-004)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiPresupuestos>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba({ reales: ['presupuestos', 'clientes'] });
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiPresupuestos(ctx, arq);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  async function conIva() {
    // Ítem: 10 m² a $ 100 (costo $ 60): subtotal 1000, costo 600.
    const p = await api.obraLista();
    const actual = (await api.get(`/presupuestos/${p.id}`)).body;
    const res = await api.patch(`/presupuestos/${p.id}`, {
      discriminaIva: true,
      pctImprevistos: '10',
      actualizadoEn: actual.actualizadoEn,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return p;
  }

  it('suma el 21 % sobre subtotal más imprevistos; el margen va sin IVA', async () => {
    const p = await conIva();
    const { totales } = (await api.get(`/presupuestos/${p.id}`)).body;
    expect(totales).toMatchObject({
      subtotal: '1000.00',
      imprevistos: '100.00',
      iva: '231.00',
      total: '1331.00',
      costo: '600.00',
      margen: '500.00',
    });
  });

  it('el plan reparte el total con IVA y el link lo muestra discriminado', async () => {
    const p = await conIva();
    expect((await api.planSimple(p.id)).status).toBe(200);
    const { cuotas } = (await api.get(`/presupuestos/${p.id}`)).body;
    expect(cuotas[0].monto).toBe('1331.00');

    const { token } = await api.enviar(p.id);
    const vista = (await api.publico.ver(token)).body;
    expect(vista.renglones).toMatchObject({
      iva: { porcentaje: '21', monto: '231.00' },
      total: '1331.00',
    });
    expect(JSON.stringify(vista)).not.toMatch(/costo|margen/i);
  });

  it('sin IVA el campo viene vacío y el total no lo suma', async () => {
    const p = await api.obraLista();
    const { totales } = (await api.get(`/presupuestos/${p.id}`)).body;
    expect(totales).toMatchObject({ iva: null, total: '1000.00' });
  });
});
