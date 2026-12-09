// T009 (spec 005, RF-6): la Arquitecta suspende con motivo (visible u oculto
// para el cliente) y reanuda con motivo; se avisa a todos y se emiten los
// eventos para pausar tareas y recalcular el cronograma.
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import { apiObras } from './apoyo/obras.js';
import { eventosOutbox } from './apoyo/presupuestos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

const API = '/api/v1';

describe('Suspender y reanudar (RF-6)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiObras>;

  const accion = (s: Sesion, obraId: string, que: string, datos: object) =>
    ctx.http().post(`${API}/obras/${obraId}/${que}`).set(s.auth).send(datos);
  const version = async (obraId: string) =>
    (await ctx.prisma.obra.findUniqueOrThrow({ where: { id: obraId } }))
      .version;

  /** Obra en curso con diseñador. */
  async function enCurso() {
    const o = await api.obraCreada();
    const dis = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: {
        estado: 'EN_CURSO',
        disenadorId: dis.id,
        tieneDiseno: true,
        fechaInicio: new Date(),
      },
    });
    return { ...o, dis };
  }

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiObras(ctx, arq, adm);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  it('suspende con motivo visible: el cliente lo recibe (CA-6.1)', async () => {
    const { obra, usuario, dis } = await enCurso();
    const r = await accion(arq, obra.id, 'suspender', {
      version: await version(obra.id),
      motivo: 'Lluvias intensas',
      visibleCliente: true,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.estado).toBe('SUSPENDIDA');
    const cambio = await ctx.prisma.cambioEstadoObra.findFirstOrThrow({
      where: { obraId: obra.id, a: 'SUSPENDIDA' },
    });
    expect(cambio).toMatchObject({
      de: 'EN_CURSO',
      motivo: 'Lluvias intensas',
      visibleCliente: true,
      usuarioId: arq.usuarioId,
    });
    expect(
      ctx.dobles.notificador.ultimo(usuario.email, 'OBRA_SUSPENDIDA').datos
        .motivo,
    ).toBe('Lluvias intensas');
    expect(
      ctx.dobles.notificador.ultimo(dis.email, 'OBRA_SUSPENDIDA').datos.motivo,
    ).toBe('Lluvias intensas');
    expect(
      (await eventosOutbox(ctx, 'obra.suspendida')).filter(
        (e) => e.obraId === obra.id,
      ),
    ).toEqual([
      expect.objectContaining({ obraId: obra.id, motivo: 'Lluvias intensas' }),
    ]);
  });

  it('con motivo oculto, el cliente recibe el aviso sin el motivo (CA-6.1)', async () => {
    const { obra, usuario, dis } = await enCurso();
    const r = await accion(arq, obra.id, 'suspender', {
      version: await version(obra.id),
      motivo: 'Problema con el contratista de electricidad',
      visibleCliente: false,
    });
    expect(r.status).toBe(200);
    expect(
      ctx.dobles.notificador.ultimo(usuario.email, 'OBRA_SUSPENDIDA').datos
        .motivo,
    ).toBeUndefined();
    expect(
      ctx.dobles.notificador.ultimo(dis.email, 'OBRA_SUSPENDIDA').datos.motivo,
    ).toBe('Problema con el contratista de electricidad');
  });

  it('reanuda con motivo: En curso, evento para recalcular y avisos (CA-6.3)', async () => {
    const { obra, usuario } = await enCurso();
    await accion(arq, obra.id, 'suspender', {
      version: await version(obra.id),
      motivo: 'Feriado largo',
      visibleCliente: true,
    });
    const r = await accion(arq, obra.id, 'reanudar', {
      version: await version(obra.id),
      motivo: 'Terminó el feriado',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.estado).toBe('EN_CURSO');
    expect(
      (await eventosOutbox(ctx, 'obra.reanudada')).filter(
        (e) => e.obraId === obra.id,
      ),
    ).toEqual([
      expect.objectContaining({
        obraId: obra.id,
        motivo: 'Terminó el feriado',
      }),
    ]);
    expect(
      ctx.dobles.notificador.de(usuario.email, 'OBRA_REANUDADA'),
    ).toHaveLength(1);
  });

  it('el motivo es obligatorio y las transiciones se respetan', async () => {
    const { obra } = await api.obraCreada();
    const v = await version(obra.id);
    expect(
      (
        await accion(arq, obra.id, 'suspender', {
          version: v,
          motivo: ' ',
          visibleCliente: false,
        })
      ).status,
    ).toBe(400);
    expect(
      (await accion(arq, obra.id, 'suspender', { version: v })).status,
    ).toBe(400);
    // Pendiente de inicio no se suspende ni se reanuda.
    const s = await accion(arq, obra.id, 'suspender', {
      version: v,
      motivo: 'x',
      visibleCliente: false,
    });
    expect(s.status).toBe(409);
    expect(s.body.codigo).toBe('TRANSICION_INVALIDA');
    expect(
      (await accion(arq, obra.id, 'reanudar', { version: v, motivo: 'x' })).body
        .codigo,
    ).toBe('TRANSICION_INVALIDA');
  });

  it('solo la Arquitecta suspende (regla 1)', async () => {
    const { obra } = await enCurso();
    const r = await accion(adm, obra.id, 'suspender', {
      version: await version(obra.id),
      motivo: 'x',
      visibleCliente: false,
    });
    expect(r.status).toBe(403);
  });
  it('historial de estados: el cliente ve solo los motivos visibles (CA-6.1, T029)', async () => {
    const { obra, cliente, dis } = await enCurso();
    await accion(arq, obra.id, 'suspender', {
      version: await version(obra.id),
      motivo: 'Lluvia',
      visibleCliente: true,
    });
    await accion(arq, obra.id, 'reanudar', {
      version: await version(obra.id),
      motivo: 'Paró',
    });
    await accion(arq, obra.id, 'suspender', {
      version: await version(obra.id),
      motivo: 'Lío con el electricista',
      visibleCliente: false,
    });
    const ruta = `${API}/obras/${obra.id}/cambios-estado`;

    const a = await ctx.http().get(ruta).set(arq.auth);
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(
      a.body
        .slice(0, 3)
        .map((c: { a: string; motivo: string | null }) => [c.a, c.motivo]),
    ).toEqual([
      ['SUSPENDIDA', 'Lío con el electricista'],
      ['EN_CURSO', 'Paró'],
      ['SUSPENDIDA', 'Lluvia'],
    ]);
    expect(a.body[0]).toMatchObject({
      visibleCliente: false,
      usuarioId: arq.usuarioId,
    });

    const c = await ctx.http().get(ruta).set(cliente.auth);
    expect(c.status).toBe(200);
    expect(
      c.body
        .slice(0, 3)
        .map((x: { a: string; motivo: string | null }) => [x.a, x.motivo]),
    ).toEqual([
      ['SUSPENDIDA', null],
      ['EN_CURSO', null],
      ['SUSPENDIDA', 'Lluvia'],
    ]);
    expect(c.body[0].usuarioId).toBeUndefined();
    expect(c.body[0].visibleCliente).toBeUndefined();

    const sd = await iniciarSesion(ctx, dis.email);
    expect((await ctx.http().get(ruta).set(sd.auth)).body[0].motivo).toBe(
      'Lío con el electricista',
    );
  });
});
