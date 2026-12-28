// Spec 013, T006: barrido horario de terminaciones (CA-2.2, CA-5.1b, H12).
// Recordatorio al titular N días antes de la fecha límite (2 por defecto) y
// aviso a la Arquitecta al vencer, una vez cada uno; prorrogar los rearma;
// elegida, cancelada u obra fuera de Pendiente de inicio y En curso no
// avisan; la visita se recuerda 24 h antes, una vez, y modificarla rearma.
// Con el RELOJ de prueba; cada test lo devuelve a su lugar.
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTerminaciones, DIA } from './apoyo/terminaciones.js';

const HORA = 3_600_000;

describe('Terminaciones: recordatorios (CA-2.2, CA-5.1b)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiTerminaciones>;
  let corrido = 0;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    const adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiTerminaciones(ctx, arq, adm);
  });
  afterEach(() => {
    ctx.dobles.reloj.avanzar(-corrido);
    corrido = 0;
  });
  afterAll(() => ctx?.cerrar());

  const avanzar = (ms: number) => {
    ctx.dobles.reloj.avanzar(ms);
    corrido += ms;
  };

  const recordatorios = (email: string, seleccionId: string) =>
    api.emails(email, 'SELECCION_RECORDATORIO', 'seleccionId', seleccionId);
  const vencidas = (seleccionId: string) =>
    api.emails(arq.email, 'SELECCION_VENCIDA', 'seleccionId', seleccionId);
  const deVisita = (email: string, visitaId: string) =>
    api.emails(email, 'VISITA_COMPRAS_RECORDATORIO', 'visitaId', visitaId);

  it('recordatorio al titular 2 días antes, una sola vez; al vencer, un aviso a la Arquitecta, una sola vez; vencida se elige igual (CA-2.2, H4, H12)', async () => {
    const o = await api.obraConCliente();
    const s = await api.seleccion(o.obra.id, { fechaLimite: api.hoy(5) });

    await api.barrido();
    expect(recordatorios(o.usuario.email, s.id)).toHaveLength(0);

    // Faltan 3 días: todavía no.
    avanzar(2 * DIA);
    await api.barrido();
    expect(recordatorios(o.usuario.email, s.id)).toHaveLength(0);

    // Faltan 2 días: sale una vez.
    avanzar(DIA);
    await api.barrido();
    await api.barrido();
    const r = recordatorios(o.usuario.email, s.id);
    expect(r).toHaveLength(1);
    expect(r[0].datos).toMatchObject({
      titulo: s.titulo,
      fechaLimite: s.fechaLimite,
    });
    expect(vencidas(s.id)).toHaveLength(0);
    expect(
      (await ctx.prisma.seleccion.findUniqueOrThrow({ where: { id: s.id } }))
        .recordatorioEnviadoEn,
    ).not.toBeNull();

    // El día de la fecha límite todavía no venció.
    avanzar(2 * DIA);
    await api.barrido();
    expect(vencidas(s.id)).toHaveLength(0);

    // Al día siguiente: un aviso a la Arquitecta, una vez.
    avanzar(DIA);
    await api.barrido();
    await api.barrido();
    const v = vencidas(s.id);
    expect(v).toHaveLength(1);
    expect(v[0].datos).toMatchObject({
      titulo: s.titulo,
      obraId: o.obra.id,
    });
    expect(recordatorios(o.usuario.email, s.id)).toHaveLength(1);

    // Vencida se elige igual.
    const e = await api.elegir(s.id, s.opciones[0].id, o.cliente);
    expect(e.status, JSON.stringify(e.body)).toBe(200);
  });

  it('prorrogar rearma el recordatorio y el aviso de vencida (H12)', async () => {
    const o = await api.obraConCliente();
    const s = await api.seleccion(o.obra.id, { fechaLimite: api.hoy(1) });
    // Falta un día: el recordatorio sale ya.
    await api.barrido();
    expect(recordatorios(o.usuario.email, s.id)).toHaveLength(1);
    avanzar(2 * DIA);
    await api.barrido();
    expect(vencidas(s.id)).toHaveLength(1);

    const p = await api.prorrogar(s.id, api.hoy(4));
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    await api.barrido();
    expect(recordatorios(o.usuario.email, s.id)).toHaveLength(1);

    avanzar(2 * DIA);
    await api.barrido();
    expect(recordatorios(o.usuario.email, s.id)).toHaveLength(2);
    avanzar(3 * DIA);
    await api.barrido();
    expect(vencidas(s.id)).toHaveLength(2);
  });

  it('elegida, cancelada u obra Suspendida o Finalizada no avisan (CA-2.2)', async () => {
    const o = await api.obraConCliente();
    const elegida = await api.seleccion(o.obra.id, { fechaLimite: api.hoy(1) });
    const cancelada = await api.seleccion(o.obra.id, {
      fechaLimite: api.hoy(1),
    });
    expect(
      (await api.elegir(elegida.id, elegida.opciones[0].id, o.cliente)).status,
    ).toBe(200);
    expect((await api.cancelar(cancelada.id, 'No va')).status).toBe(200);

    const suspendida = await api.obraConCliente();
    const enSuspendida = await api.seleccion(suspendida.obra.id, {
      fechaLimite: api.hoy(1),
    });
    await api.forzarEstado(suspendida.obra.id, 'SUSPENDIDA');
    const finalizada = await api.obraConCliente();
    const enFinalizada = await api.seleccion(finalizada.obra.id, {
      fechaLimite: api.hoy(1),
    });
    await api.forzarEstado(finalizada.obra.id, 'FINALIZADA');

    avanzar(3 * DIA);
    await api.barrido();
    expect({
      elegida: [
        recordatorios(o.usuario.email, elegida.id).length,
        vencidas(elegida.id).length,
      ],
      cancelada: [
        recordatorios(o.usuario.email, cancelada.id).length,
        vencidas(cancelada.id).length,
      ],
      suspendida: [
        recordatorios(suspendida.usuario.email, enSuspendida.id).length,
        vencidas(enSuspendida.id).length,
      ],
      finalizada: [
        recordatorios(finalizada.usuario.email, enFinalizada.id).length,
        vencidas(enFinalizada.id).length,
      ],
    }).toEqual({
      elegida: [0, 0],
      cancelada: [0, 0],
      suspendida: [0, 0],
      finalizada: [0, 0],
    });
  });

  it('visita: un recordatorio al titular 24 h antes, una sola vez; modificarla lo rearma (CA-5.1b)', async () => {
    const o = await api.obraConCliente();
    const v = await api.visita(o.obra.id, {
      inicio: api.ahoraMas(3 * DIA).toISOString(),
    });
    await api.barrido();
    expect(deVisita(o.usuario.email, v.id)).toHaveLength(0);

    // A 25 h: todavía no.
    avanzar(2 * DIA - HORA);
    await api.barrido();
    expect(deVisita(o.usuario.email, v.id)).toHaveLength(0);

    // A 23 h: sale una vez.
    avanzar(2 * HORA);
    await api.barrido();
    await api.barrido();
    const r = deVisita(o.usuario.email, v.id);
    expect(r).toHaveLength(1);
    expect(r[0].datos).toMatchObject({
      lugar: v.lugar,
      lista: v.lista,
      inicio: v.inicio,
    });

    // Modificarla a dentro de 3 días rearma el recordatorio.
    const m = await api.modificarVisita(v.id, {
      inicio: api.ahoraMas(3 * DIA).toISOString(),
    });
    expect(m.status, JSON.stringify(m.body)).toBe(200);
    avanzar(2 * DIA + HORA);
    await api.barrido();
    expect(deVisita(o.usuario.email, v.id)).toHaveLength(2);
  });

  it('visita agendada a menos de 24 h o cancelada: sin recordatorio (CA-5.1b)', async () => {
    const o = await api.obraConCliente();
    const cerca = await api.visita(o.obra.id, {
      inicio: api.ahoraMas(10 * HORA).toISOString(),
    });
    const cancelada = await api.visita(o.obra.id, {
      inicio: api.ahoraMas(2 * DIA).toISOString(),
    });
    expect((await api.cancelarVisita(cancelada.id, 'Llueve')).status).toBe(200);
    // La cercana ya está dentro de las 24 h, pero se agendó con menos de un día.
    await api.barrido();
    expect(deVisita(o.usuario.email, cerca.id)).toHaveLength(0);
    // La cancelada estaría dentro de su ventana.
    avanzar(DIA + 2 * HORA);
    await api.barrido();
    expect({
      cerca: deVisita(o.usuario.email, cerca.id).length,
      cancelada: deVisita(o.usuario.email, cancelada.id).length,
    }).toEqual({ cerca: 0, cancelada: 0 });
  });
});
