// T013 (spec 004, RF-9): la Arquitecta y el cliente ven % ejecutado contra %
// pagado; si lo pagado se adelanta más allá del umbral se avisa a la
// Arquitecta. El avance certificado (spec 007) se simula en AvanceCertificadoPort.
import { vi } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiCobros } from './apoyo/cobros.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import {
  AVANCE_CERTIFICADO,
  type AvanceCertificadoPort,
} from '../../src/modules/cobros/puertos/puertos.js';

const PLAN = [
  { numero: 1, porcentaje: '60', disparadorTipo: 'AL_ACEPTAR' },
  {
    numero: 2,
    porcentaje: '40',
    disparadorTipo: 'HITO_EVENTO',
    disparadorValor: { hito: 'Contra entrega' },
  },
];

describe('Ejecutado contra pagado (RF-9)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiCobros>;
  let avance: AvanceCertificadoPort;

  /** Simula el avance certificado de un presupuesto. */
  const certificado = (presupuestoId: string, pct: string) =>
    vi
      .spyOn(avance, 'avance')
      .mockImplementation(async (id) => (id === presupuestoId ? pct : null));

  beforeAll(async () => {
    ctx = await crearAppDePrueba({ reales: ['presupuestos', 'clientes'] });
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCobros(ctx, arq);
    avance = ctx.app.get<AvanceCertificadoPort>(AVANCE_CERTIFICADO);
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it('la Arquitecta y el cliente ven % pagado y % ejecutado (CA-9.2)', async () => {
    const { p, cliente, cuotas } = await api.aceptada(PLAN);
    await api.pagar(adm, cliente, cuotas[0]);
    certificado(p.id, '50.00');
    for (const s of [arq, cliente]) {
      const res = await api
        .como(s)
        .get(`/presupuestos/${p.id}/ejecutado-vs-pagado`);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toEqual({
        presupuestoId: p.id,
        moneda: 'ARS',
        total: '1000.00',
        pagado: '600.00',
        pagadoPct: '60.00',
        ejecutadoPct: '50.00',
        diferenciaPct: '10.00',
        umbralPct: 15,
        alerta: false,
      });
    }
  });

  it('sin avance certificado todavía (antes de la 007) muestra solo lo pagado', async () => {
    const { p } = await api.aceptada(PLAN);
    const res = await api
      .como(arq)
      .get(`/presupuestos/${p.id}/ejecutado-vs-pagado`);
    expect(res.body).toMatchObject({
      pagadoPct: '0.00',
      ejecutadoPct: null,
      alerta: false,
    });
  });

  it('al pagar más allá del umbral avisa a la Arquitecta (CA-9.3)', async () => {
    const { p, cliente, cuotas } = await api.aceptada(PLAN);
    certificado(p.id, '40.00');
    await api.pagar(adm, cliente, cuotas[0]);
    const arqUsuario = await ctx.prisma.usuario.findUniqueOrThrow({
      where: { id: arq.usuarioId },
    });
    const aviso = await esperarA(async () =>
      ctx.dobles.notificador.enviados.find(
        (m) => m.tipo === 'ALERTA_EJECUTADO' && m.datos.presupuestoId === p.id,
      ),
    );
    expect(aviso.para).toBe(arqUsuario.email);
    expect(aviso.datos).toMatchObject({
      pagadoPct: '60.00',
      ejecutadoPct: '40.00',
    });
  });

  it('dentro del umbral no avisa', async () => {
    const { p, cliente, cuotas } = await api.aceptada(PLAN);
    certificado(p.id, '50.00');
    await api.pagar(adm, cliente, cuotas[0]);
    await new Promise((r) => setTimeout(r, 800));
    expect(
      ctx.dobles.notificador.enviados.some(
        (m) => m.tipo === 'ALERTA_EJECUTADO' && m.datos.presupuestoId === p.id,
      ),
    ).toBe(false);
  });

  it('un cliente ajeno no lo ve', async () => {
    const { p } = await api.aceptada(PLAN);
    const otro = await api.aceptada();
    esProblema(
      await api
        .como(otro.cliente)
        .get(`/presupuestos/${p.id}/ejecutado-vs-pagado`),
      404,
      'NO_ENCONTRADO',
    );
  });
});
