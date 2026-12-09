// T012 (spec 004, RF-8): el barrido diario recuerda la cuota 3 días antes y
// el día del vencimiento, la vence al día siguiente sin pago y avisa a
// Administración; la lista de morosos y el recordatorio manual. El "hoy" se
// pasa al barrido (reloj simulado) y se acota a los presupuestos del test.
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiCobros } from './apoyo/cobros.js';
import { crearUsuario } from './apoyo/datos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { BarridoCobros } from '../../src/modules/cobros/jobs/barrido.service.js';

const PLAN = [
  { numero: 1, porcentaje: '50', disparadorTipo: 'AL_ACEPTAR' },
  {
    numero: 2,
    porcentaje: '50',
    disparadorTipo: 'FECHA',
    disparadorValor: { fecha: '2041-03-10' },
  },
];
/** Mediodía en Buenos Aires del día dado. */
const dia = (d: string) => new Date(`${d}T15:00:00Z`);

describe('Recordatorios y morosos (RF-8)', () => {
  let ctx: Contexto;
  let adm: Sesion;
  let api: ReturnType<typeof apiCobros>;
  let barrido: BarridoCobros;

  const recordatorios = (cuotaId: string) =>
    ctx.dobles.notificador.enviados.filter(
      (m) => m.tipo === 'CUOTA_RECORDATORIO' && m.datos.cuotaId === cuotaId,
    );

  async function conSenaPagada() {
    const a = await api.aceptada(PLAN);
    await api.pagar(adm, a.cliente, a.cuotas[0]);
    return { ...a, cuota: a.cuotas[1] };
  }

  beforeAll(async () => {
    ctx = await crearAppDePrueba({ reales: ['presupuestos', 'clientes'] });
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCobros(ctx, arq);
    barrido = ctx.app.get(BarridoCobros);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it('recuerda 3 días antes (sin repetir el aviso de habilitación) y el día del vencimiento (CA-8.1)', async () => {
    const { p, cuota, usuario } = await conSenaPagada();
    const ambito = { presupuestoIds: [p.id] };
    // Se habilita el 07/03: ese día ya le llega el aviso de cuota habilitada.
    await barrido.barrer(dia('2041-03-07'), ambito);
    expect(
      (await ctx.prisma.cuota.findUniqueOrThrow({ where: { id: cuota.id } }))
        .estado,
    ).toBe('HABILITADA');
    expect(recordatorios(cuota.id)).toEqual([]);
    await barrido.barrer(dia('2041-03-08'), ambito);
    expect(recordatorios(cuota.id)).toEqual([]);
    await barrido.barrer(dia('2041-03-10'), ambito);
    await barrido.barrer(dia('2041-03-10'), ambito);
    const r = recordatorios(cuota.id);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      para: usuario.email,
      datos: { cuando: 'DIA', venceEn: '2041-03-10' },
    });
  });

  it('si ya estaba habilitada antes, el recordatorio previo llega 3 días antes', async () => {
    const { p, cuota } = await conSenaPagada();
    const ambito = { presupuestoIds: [p.id] };
    await ctx.prisma.cuota.update({
      where: { id: cuota.id },
      data: {
        estado: 'HABILITADA',
        habilitadaEn: new Date('2041-01-01T12:00:00Z'),
      },
    });
    await barrido.barrer(dia('2041-03-06'), ambito);
    expect(recordatorios(cuota.id)).toEqual([]);
    await barrido.barrer(dia('2041-03-07'), ambito);
    await barrido.barrer(dia('2041-03-08'), ambito);
    expect(recordatorios(cuota.id).map((m) => m.datos.cuando)).toEqual([
      'PREVIO',
    ]);
  });

  it('al día siguiente sin pago la vence, avisa a Administración y aparece en morosos (CA-8.2)', async () => {
    const admin = await crearUsuario(ctx, { perfil: 'ADMINISTRACION' });
    const { p, cuota, ficha } = await conSenaPagada();
    const ambito = { presupuestoIds: [p.id] };
    await barrido.barrer(dia('2041-03-10'), ambito);
    expect(
      (await ctx.prisma.cuota.findUniqueOrThrow({ where: { id: cuota.id } }))
        .estado,
    ).toBe('HABILITADA');
    await barrido.barrer(dia('2041-03-11'), ambito);
    expect(
      (await ctx.prisma.cuota.findUniqueOrThrow({ where: { id: cuota.id } }))
        .estado,
    ).toBe('VENCIDA');
    await esperarA(async () =>
      ctx.dobles.notificador.enviados.find(
        (m) =>
          m.tipo === 'CUOTA_VENCIDA' &&
          m.para === admin.email &&
          m.datos.cuotaId === cuota.id,
      ),
    );

    const res = await api.como(adm).get('/morosos');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const fila = res.body.find(
      (m: { cuota: { id: string } }) => m.cuota.id === cuota.id,
    );
    expect(fila).toMatchObject({
      cliente: { id: ficha.id, nombre: `${ficha.nombre} ${ficha.apellido}` },
      presupuesto: { id: p.id },
      cuota: {
        numero: 2,
        monto: '500.00',
        moneda: 'ARS',
        estado: 'VENCIDA',
        fechaPrevista: '2041-03-10',
      },
    });
    expect(fila.diasDeAtraso).toEqual(expect.any(Number));
  });

  it('una cuota en validación no vence', async () => {
    const { p, cuota, cliente } = await conSenaPagada();
    const ambito = { presupuestoIds: [p.id] };
    await barrido.barrer(dia('2041-03-08'), ambito);
    await api.subirComprobante(cliente, cuota.id, '500.00');
    await barrido.barrer(dia('2041-03-20'), ambito);
    expect(
      (await ctx.prisma.cuota.findUniqueOrThrow({ where: { id: cuota.id } }))
        .estado,
    ).toBe('EN_VALIDACION');
  });

  it('Administración manda un recordatorio manual (CA-8.3)', async () => {
    const { p, cuota, usuario } = await conSenaPagada();
    esProblema(
      await api.como(adm).post(`/cuotas/${cuota.id}/recordar`),
      409,
      'CUOTA_NO_HABILITADA',
    );
    await barrido.barrer(dia('2041-03-11'), { presupuestoIds: [p.id] });
    const res = await api.como(adm).post(`/cuotas/${cuota.id}/recordar`);
    expect(res.status, JSON.stringify(res.body)).toBe(204);
    expect(recordatorios(cuota.id).at(-1)).toMatchObject({
      para: usuario.email,
      datos: { cuando: 'MANUAL' },
    });
  });

  it('el cliente no ve morosos ni manda recordatorios', async () => {
    const { cliente, cuota } = await conSenaPagada();
    esProblema(await api.como(cliente).get('/morosos'), 403, 'SIN_PERMISO');
    esProblema(
      await api.como(cliente).post(`/cuotas/${cuota.id}/recordar`),
      403,
      'SIN_PERMISO',
    );
  });
});
