// T008 (spec 005, RF-5): el inicio de la obra muestra sus condiciones; si
// falta alguna se rechaza; si están todas, la obra pasa a En curso, se
// emite ObraIniciada y se avisa a cliente, diseñador y contratistas.
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import { apiObras } from './apoyo/obras.js';
import { eventosOutbox } from './apoyo/presupuestos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import {
  CRONOGRAMA_ARMADO,
  type CronogramaArmadoPort,
  DISENO_CERRADO,
  type DisenoCerradoPort,
  TAREAS_ASIGNADAS,
  type TareasAsignadasPort,
} from '../../src/modules/obras/puertos/puertos.js';

const API = '/api/v1';

describe('Iniciar la obra (RF-5)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiObras>;

  const condiciones = (s: Sesion, obraId: string) =>
    ctx.http().get(`${API}/obras/${obraId}/condiciones-inicio`).set(s.auth);
  const iniciar = (s: Sesion, obraId: string, version: number) =>
    ctx
      .http()
      .post(`${API}/obras/${obraId}/iniciar`)
      .set(s.auth)
      .send({ version });

  /** Los puertos de 006, 007 y 008 dicen que todo está listo. */
  function todoListo(contratistas: string[] = []) {
    const espias = [
      vi
        .spyOn(ctx.app.get<CronogramaArmadoPort>(CRONOGRAMA_ARMADO), 'armado')
        .mockResolvedValue(true),
      vi
        .spyOn(ctx.app.get<DisenoCerradoPort>(DISENO_CERRADO), 'aprobado')
        .mockResolvedValue(true),
      vi
        .spyOn(
          ctx.app.get<TareasAsignadasPort>(TAREAS_ASIGNADAS),
          'todasAsignadasYAceptadas',
        )
        .mockResolvedValue(true),
      vi
        .spyOn(
          ctx.app.get<TareasAsignadasPort>(TAREAS_ASIGNADAS),
          'contratistas',
        )
        .mockResolvedValue(contratistas),
    ];
    return () => espias.forEach((e) => e.mockRestore());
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

  it('sin cronograma ni tareas, las condiciones lo muestran y no se inicia (CA-5.1, CA-5.2)', async () => {
    const { obra } = await api.obraCreada();
    const r = await condiciones(arq, obra.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({
      puedeIniciar: false,
      condiciones: [
        expect.objectContaining({ codigo: 'SENA_VALIDADA', cumplida: true }),
        expect.objectContaining({
          codigo: 'CRONOGRAMA_ARMADO',
          cumplida: false,
          enlace: `/obras/${obra.id}/cronograma`,
        }),
        expect.objectContaining({
          codigo: 'TAREAS_ASIGNADAS',
          cumplida: false,
          enlace: `/obras/${obra.id}/tareas`,
        }),
      ],
    });
    const i = await iniciar(arq, obra.id, obra.version);
    expect(i.status).toBe(409);
    expect(i.body.codigo).toBe('CONDICIONES_INICIO_INCUMPLIDAS');
    expect(
      i.body.condiciones
        .filter((c: { cumplida: boolean }) => !c.cumplida)
        .map((c: { codigo: string }) => c.codigo),
    ).toEqual(['CRONOGRAMA_ARMADO', 'TAREAS_ASIGNADAS']);
    expect(
      (await ctx.prisma.obra.findUniqueOrThrow({ where: { id: obra.id } }))
        .estado,
    ).toBe('PENDIENTE_DE_INICIO');
  });

  it('con diseñador, el diseño aprobado también es condición (CA-3.1)', async () => {
    const { obra } = await api.obraCreada();
    const dis = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    await ctx
      .http()
      .patch(`${API}/obras/${obra.id}`)
      .set(arq.auth)
      .send({ disenadorId: dis.id });
    const restaurar = todoListo();
    const diseno = vi
      .spyOn(ctx.app.get<DisenoCerradoPort>(DISENO_CERRADO), 'aprobado')
      .mockResolvedValue(false);
    try {
      const r = await condiciones(arq, obra.id);
      expect(r.body.puedeIniciar).toBe(false);
      expect(r.body.condiciones.at(-1)).toMatchObject({
        codigo: 'DISENO_APROBADO',
        cumplida: false,
      });
    } finally {
      diseno.mockRestore();
      restaurar();
    }
  });

  it('con todo listo, inicia: En curso, registro, ObraIniciada y avisos (CA-5.3)', async () => {
    const { obra, usuario } = await api.obraCreada();
    const dis = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const cont = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    await ctx
      .http()
      .patch(`${API}/obras/${obra.id}`)
      .set(arq.auth)
      .send({ disenadorId: dis.id });
    const { version } = await ctx.prisma.obra.findUniqueOrThrow({
      where: { id: obra.id },
    });
    const restaurar = todoListo([cont.id]);
    try {
      expect((await condiciones(arq, obra.id)).body.puedeIniciar).toBe(true);
      // Una versión vieja no pisa un cambio ajeno.
      expect((await iniciar(arq, obra.id, version + 5)).body.codigo).toBe(
        'OBRA_MODIFICADA',
      );

      const r = await iniciar(arq, obra.id, version);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body).toMatchObject({
        id: obra.id,
        estado: 'EN_CURSO',
        version: version + 1,
      });
      expect(r.body.fechaInicio).toBeTruthy();

      const cambios = await ctx.prisma.cambioEstadoObra.findMany({
        where: { obraId: obra.id },
        orderBy: { fecha: 'asc' },
      });
      expect(cambios.at(-1)).toMatchObject({
        de: 'PENDIENTE_DE_INICIO',
        a: 'EN_CURSO',
        usuarioId: arq.usuarioId,
      });
      expect(
        (await eventosOutbox(ctx, 'obra.iniciada')).filter(
          (e) => e.obraId === obra.id,
        ),
      ).toHaveLength(1);
      for (const email of [usuario.email, dis.email, cont.email])
        expect(
          ctx.dobles.notificador.de(email, 'OBRA_INICIADA'),
          email,
        ).toHaveLength(1);

      // Ya iniciada, no se vuelve a iniciar.
      const otra = await iniciar(arq, obra.id, version + 1);
      expect(otra.status).toBe(409);
      expect(otra.body.codigo).toBe('TRANSICION_INVALIDA');
    } finally {
      restaurar();
    }
  });

  it('solo la Arquitecta inicia (regla 1); el diseñador ve las condiciones', async () => {
    const { obra } = await api.obraCreada();
    expect((await iniciar(adm, obra.id, obra.version)).status).toBe(403);
    expect((await condiciones(adm, obra.id)).status).toBe(200);
    const dis = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    await ctx
      .http()
      .patch(`${API}/obras/${obra.id}`)
      .set(arq.auth)
      .send({ disenadorId: dis.id });
    const s = await iniciarSesion(ctx, dis.email);
    expect((await condiciones(s, obra.id)).status).toBe(200);
    expect((await iniciar(s, obra.id, obra.version)).status).toBe(403);
  });
});
