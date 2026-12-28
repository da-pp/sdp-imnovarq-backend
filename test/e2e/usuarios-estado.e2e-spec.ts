// T015 · RF-6: bloquear, desbloquear y dar de baja.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { arquitecta, CLAVE, crearUsuario } from './apoyo/datos.js';
import { TokensService } from '../../src/modules/auth/tokens.service.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Bloqueo y baja (RF-6)', () => {
  let ctx: Contexto;
  let sis: Sesion;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    sis = await sesionComo(ctx, 'SISTEMA');
  });

  afterAll(async () => {
    await ctx.cerrar();
  });

  const accion = (id: string, nombre: string, sesion: Sesion = sis) =>
    ctx.http().post(`/api/v1/usuarios/${id}/${nombre}`).set(sesion.auth);
  const login = (email: string) =>
    ctx.http().post('/api/v1/auth/login').send({ email, password: CLAVE });

  it('bloquear cierra todas las sesiones y le impide entrar (CA-6.1)', async () => {
    const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const sesion = await iniciarSesion(ctx, u.email);

    const res = await accion(u.id, 'bloquear').expect(200);
    expect(res.body.estado).toBe('BLOQUEADA');

    esProblema(
      await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', sesion.cookieRefresh!),
      401,
      'NO_AUTENTICADO',
    );
    esProblema(
      await ctx.http().get('/api/v1/yo').set(sesion.auth),
      401,
      'NO_AUTENTICADO',
    );
    esProblema(await login(u.email), 403, 'CUENTA_INHABILITADA');
  });

  it('desbloquear lo revierte (CA-6.1)', async () => {
    const u = await crearUsuario(ctx, {
      perfil: 'DISENADOR',
      estado: 'BLOQUEADA',
    });
    const res = await accion(u.id, 'desbloquear').expect(200);
    expect(res.body.estado).toBe('ACTIVA');
    await login(u.email).expect(200);
  });

  it('la baja es lógica: no entra más pero su registro se conserva (CA-6.2)', async () => {
    const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const res = await accion(u.id, 'baja').expect(200);

    expect(res.body.estado).toBe('BAJA');
    const conservado = await ctx.prisma.usuario.findUniqueOrThrow({
      where: { id: u.id },
    });
    expect(conservado).toMatchObject({
      nombre: u.nombre,
      apellido: u.apellido,
      estado: 'BAJA',
    });
    esProblema(await login(u.email), 403, 'CUENTA_INHABILITADA');
  });

  it('no da de baja a un contratista con tareas abiertas y las lista (CA-6.3)', async () => {
    const u = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    const tareas = [
      { id: 't1', titulo: 'Colocar porcellanato', estado: 'EN_CURSO' },
      { id: 't2', titulo: 'Pintar living', estado: 'ASIGNADA' },
    ];
    ctx.dobles.tareasAbiertas.fijar(u.id, tareas);

    const res = await accion(u.id, 'baja');
    esProblema(res, 409, 'CONTRATISTA_CON_TAREAS');
    expect(res.body.tareas).toEqual(tareas);
    expect(
      (await ctx.prisma.usuario.findUniqueOrThrow({ where: { id: u.id } }))
        .estado,
    ).toBe('ACTIVA');
  });

  it('da de baja a un contratista sin tareas abiertas y avisa a los legajos (010 CA-7.2)', async () => {
    const u = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    await accion(u.id, 'baja').expect(200);
    expect(ctx.dobles.legajos.bajas).toContain(u.id);
  });

  it.each(['bloquear', 'baja'])(
    'no permite %s a la única Arquitecta activa (CA-6.4)',
    async (nombre) => {
      const arq = await arquitecta(ctx);
      esProblema(await accion(arq.id, nombre), 409, 'ULTIMA_ARQUITECTA');
      expect(
        (await ctx.prisma.usuario.findUniqueOrThrow({ where: { id: arq.id } }))
          .estado,
      ).toBe('ACTIVA');
    },
  );

  it.each([
    ['ACTIVA', 'desbloquear'],
    ['BAJA', 'bloquear'],
    ['BAJA', 'desbloquear'],
    ['BAJA', 'baja'],
  ] as const)('desde %s rechaza %s', async (estado, nombre) => {
    const u = await crearUsuario(ctx, { perfil: 'DISENADOR', estado });
    esProblema(await accion(u.id, nombre), 409, 'TRANSICION_INVALIDA');
  });

  it('un usuario inexistente responde 404', async () => {
    esProblema(
      await accion('00000000-0000-7000-8000-000000000000', 'bloquear'),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('solo Sis bloquea y da de baja (regla de negocio 1)', async () => {
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    esProblema(await accion(u.id, 'bloquear', arq), 403, 'SIN_PERMISO');
  });

  it('registra bloqueo, desbloqueo y baja en la auditoría', async () => {
    const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    await accion(u.id, 'bloquear').expect(200);
    await accion(u.id, 'desbloquear').expect(200);
    await accion(u.id, 'baja').expect(200);

    const acciones = (
      await ctx.prisma.registroAuditoria.findMany({
        where: { entidadId: u.id },
        orderBy: { fecha: 'asc' },
      })
    ).map((r) => r.accion);
    expect(acciones).toEqual([
      'USUARIO_BLOQUEO',
      'USUARIO_DESBLOQUEO',
      'USUARIO_BAJA',
    ]);
  });

  // T062 (N20): el cambio de estado es atómico frente a requests simultáneos.
  describe('cambios de estado simultáneos', () => {
    const auditados = async (id: string) =>
      (
        await ctx.prisma.registroAuditoria.findMany({
          where: { entidadId: id, accion: { startsWith: 'USUARIO_' } },
        })
      ).map((r) => r.accion);

    it('un doble bloqueo deja un solo USUARIO_BLOQUEO y el otro recibe 409', async () => {
      for (let i = 0; i < 5; i++) {
        const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
        const res = await Promise.all([
          accion(u.id, 'bloquear'),
          accion(u.id, 'bloquear'),
        ]);
        expect(res.map((r) => r.status).sort((a, b) => a - b)).toEqual([
          200, 409,
        ]);
        expect(res.find((r) => r.status === 409)?.body.codigo).toBe(
          'TRANSICION_INVALIDA',
        );
        expect(await auditados(u.id)).toEqual(['USUARIO_BLOQUEO']);
      }
    });

    it('una baja simultánea con un desbloqueo nunca revive la cuenta', async () => {
      for (let i = 0; i < 5; i++) {
        const u = await crearUsuario(ctx, {
          perfil: 'DISENADOR',
          estado: 'BLOQUEADA',
        });
        const res = await Promise.all([
          accion(u.id, 'baja'),
          accion(u.id, 'desbloquear'),
        ]);
        expect(res.every((r) => [200, 409].includes(r.status))).toBe(true);
        const final = await ctx.prisma.usuario.findUniqueOrThrow({
          where: { id: u.id },
        });
        const acciones = await auditados(u.id);
        // Cada respuesta 200 dejó un registro, y la baja (si ocurrió) es final.
        expect(acciones).toHaveLength(
          res.filter((r) => r.status === 200).length,
        );
        if (acciones.includes('USUARIO_BAJA'))
          expect(final.estado).toBe('BAJA');
        else expect(final.estado).toBe('ACTIVA');
      }
    });
  });

  // T068 · N27: bloquear y revocar las sesiones es una sola operación.
  it('si no se pueden revocar las sesiones, el bloqueo se deshace', async () => {
    const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const espia = vi
      .spyOn(ctx.app.get(TokensService), 'revocarTodas')
      .mockRejectedValueOnce(new Error('falla la base de sesiones'));
    try {
      expect((await accion(u.id, 'bloquear')).status).toBe(500);
    } finally {
      espia.mockRestore();
    }
    const despues = await ctx.prisma.usuario.findUniqueOrThrow({
      where: { id: u.id },
    });
    expect(despues.estado).toBe('ACTIVA');
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: { entidadId: u.id, accion: 'USUARIO_BLOQUEO' },
      }),
    ).toBe(0);
  });
});
