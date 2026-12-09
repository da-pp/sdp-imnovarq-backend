// T010 (spec 004, RF-6): las cuotas por fecha se habilitan 3 días antes del
// vencimiento (N-004); las de hito de evento, cuando Administración marca el
// hito; las de hito del cronograma, cuando la 006 lo aprueba (HitosPort, hoy
// simulado). Siempre con la seña ya pagada (N-007) y avisando al cliente.
import { vi } from 'vitest';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiCobros } from './apoyo/cobros.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { Disparadores } from '../../src/modules/cobros/disparadores/disparadores.service.js';
import {
  HITOS,
  type HitosPort,
} from '../../src/modules/cobros/puertos/puertos.js';

/** Fechas propias de este archivo: el barrido es global y otros e2e usan 2031. */
const PLAN = [
  { numero: 1, porcentaje: '40', disparadorTipo: 'AL_ACEPTAR' },
  {
    numero: 2,
    monto: '200.00',
    disparadorTipo: 'FECHA',
    disparadorValor: { fecha: '2040-05-10' },
  },
  {
    numero: 3,
    monto: '200.00',
    disparadorTipo: 'HITO_CRONOGRAMA',
    disparadorValor: { hito: 'Fin de instalaciones' },
  },
  {
    numero: 4,
    monto: '200.00',
    disparadorTipo: 'HITO_EVENTO',
    disparadorValor: { hito: 'Fin de fabricación' },
  },
];

describe('Cuotas por hito y por fecha (RF-6)', () => {
  let ctx: Contexto;
  let adm: Sesion;
  let api: ReturnType<typeof apiCobros>;
  let disparadores: Disparadores;

  const estado = async (id: string) =>
    (await ctx.prisma.cuota.findUniqueOrThrow({ where: { id } })).estado;

  /** Presupuesto aceptado con la seña pagada. */
  async function conSenaPagada() {
    const a = await api.aceptada(PLAN);
    await api.pagar(adm, a.cliente, a.cuotas[0]);
    return a;
  }

  beforeAll(async () => {
    ctx = await crearAppDePrueba({ reales: ['presupuestos', 'clientes'] });
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiCobros(ctx, arq);
    disparadores = ctx.app.get(Disparadores);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it('por fecha: se habilita 3 días antes del vencimiento, no antes (N-004)', async () => {
    const { p, cuotas, usuario } = await conSenaPagada();
    await disparadores.barrer(new Date('2040-05-06T15:00:00Z'), {
      presupuestoIds: [p.id],
    });
    expect(await estado(cuotas[1].id)).toBe('PROGRAMADA');
    await disparadores.barrer(new Date('2040-05-07T15:00:00Z'), {
      presupuestoIds: [p.id],
    });
    expect(await estado(cuotas[1].id)).toBe('HABILITADA');
    // CA-6.3: aviso al cliente.
    await esperarA(async () =>
      ctx.dobles.notificador.enviados.find(
        (m) =>
          m.tipo === 'CUOTA_HABILITADA' &&
          m.para === usuario.email &&
          m.datos.cuotaId === cuotas[1].id,
      ),
    );
    // Las de hito no tienen fecha: el barrido no las toca.
    expect(await estado(cuotas[3].id)).toBe('PROGRAMADA');
  });

  it('sin la seña pagada no se habilita ninguna otra (N-007)', async () => {
    const { p, cuotas } = await api.aceptada(PLAN);
    await disparadores.barrer(new Date('2040-05-09T15:00:00Z'), {
      presupuestoIds: [p.id],
    });
    expect(await estado(cuotas[1].id)).toBe('PROGRAMADA');
    esProblema(
      await api.como(adm).post(`/cuotas/${cuotas[3].id}/hito-cumplido`),
      409,
      'CUOTA_NO_HABILITADA',
    );
  });

  it('hito de evento: Administración lo marca cumplido (CA-6.2)', async () => {
    const { cuotas } = await conSenaPagada();
    const res = await api
      .como(adm)
      .post(`/cuotas/${cuotas[3].id}/hito-cumplido`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ id: cuotas[3].id, estado: 'HABILITADA' });
    expect(
      await ctx.prisma.registroAuditoria.findFirst({
        where: { accion: 'HITO_CUMPLIDO', entidadId: cuotas[3].id },
      }),
    ).not.toBeNull();
    // Dos veces no: ya está habilitada.
    esProblema(
      await api.como(adm).post(`/cuotas/${cuotas[3].id}/hito-cumplido`),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('solo las cuotas de hito de evento se marcan a mano', async () => {
    const { cuotas } = await conSenaPagada();
    for (const c of [cuotas[1], cuotas[2]])
      esProblema(
        await api.como(adm).post(`/cuotas/${c.id}/hito-cumplido`),
        409,
        'TRANSICION_INVALIDA',
      );
  });

  it('solo Administración marca hitos (matriz: comprobantes-recibos APROBAR)', async () => {
    const { cuotas, cliente } = await conSenaPagada();
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    for (const s of [arq, cliente])
      esProblema(
        await api.como(s).post(`/cuotas/${cuotas[3].id}/hito-cumplido`),
        403,
        'SIN_PERMISO',
      );
  });

  it('hito del cronograma: se habilita cuando HitosPort lo da por aprobado (CA-6.1)', async () => {
    const { p, cuotas } = await conSenaPagada();
    const hitos = ctx.app.get<HitosPort>(HITOS);
    await disparadores.barrer(new Date('2030-01-01T15:00:00Z'), {
      presupuestoIds: [p.id],
    });
    expect(await estado(cuotas[2].id)).toBe('PROGRAMADA');
    const espia = vi
      .spyOn(hitos, 'aprobado')
      .mockImplementation(
        async (presupuestoId, hito) =>
          presupuestoId === p.id && hito === 'Fin de instalaciones',
      );
    try {
      await disparadores.barrer(new Date('2030-01-01T15:00:00Z'), {
        presupuestoIds: [p.id],
      });
    } finally {
      espia.mockRestore();
    }
    expect(await estado(cuotas[2].id)).toBe('HABILITADA');
    // La 006 también puede avisar directamente al aprobar el hito.
    const otro = await conSenaPagada();
    await disparadores.alAprobarHito(otro.p.id, 'Fin de instalaciones');
    expect(await estado(otro.cuotas[2].id)).toBe('HABILITADA');
  });
});
