// T009 · RF-1: alta de cuentas internas por el Administrador del sistema.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { emailUnico } from './apoyo/datos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

const HORA = 3_600_000;

describe('Alta de cuentas por Sis (RF-1)', () => {
  let ctx: Contexto;
  let sis: Sesion;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    sis = await sesionComo(ctx, 'SISTEMA');
  });

  afterAll(async () => {
    await ctx.cerrar();
  });

  const alta = (datos: Record<string, unknown>, sesion: Sesion = sis) =>
    ctx.http().post('/api/v1/usuarios').set(sesion.auth).send(datos);

  it.each(['ARQUITECTA', 'ADMINISTRACION', 'DISENADOR', 'CONTRATISTA'])(
    'crea una cuenta %s en estado Invitada (CA-1.1)',
    async (perfil) => {
      const email = emailUnico('alta');
      const res = await alta({
        nombre: 'Lía',
        apellido: 'Sosa',
        email,
        perfil,
      });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        email,
        nombre: 'Lía',
        apellido: 'Sosa',
        perfil,
        estado: 'INVITADA',
      });
      expect(res.body.id).toBeDefined();
      expect(res.body).not.toHaveProperty('passwordHash');
    },
  );

  it('envía el email de activación con un token (CA-1.1)', async () => {
    const email = emailUnico('alta');
    await alta({ nombre: 'Lía', apellido: 'Sosa', email, perfil: 'DISENADOR' });

    const invitacion = ctx.dobles.notificador.ultimo(email, 'INVITACION');
    expect(typeof invitacion.datos.token).toBe('string');
  });

  it('el link de activación permite elegir contraseña y entrar', async () => {
    const email = emailUnico('alta');
    await alta({ nombre: 'Lía', apellido: 'Sosa', email, perfil: 'DISENADOR' });
    const { token } = ctx.dobles.notificador.ultimo(email, 'INVITACION').datos;

    await ctx
      .http()
      .post('/api/v1/auth/activar')
      .send({ token, password: 'mi-clave-nueva-1' })
      .expect(204);

    const usuario = await ctx.prisma.usuario.findUniqueOrThrow({
      where: { email },
    });
    expect(usuario.estado).toBe('ACTIVA');
    await ctx
      .http()
      .post('/api/v1/auth/login')
      .send({ email, password: 'mi-clave-nueva-1' })
      .expect(200);
  });

  it('el link de activación vence a las 72 horas (CA-1.1)', async () => {
    const email = emailUnico('alta');
    await alta({ nombre: 'Lía', apellido: 'Sosa', email, perfil: 'DISENADOR' });
    const { token } = ctx.dobles.notificador.ultimo(email, 'INVITACION').datos;

    ctx.dobles.reloj.avanzar(73 * HORA);
    const res = await ctx
      .http()
      .post('/api/v1/auth/activar')
      .send({ token, password: 'mi-clave-nueva-1' });
    esProblema(res, 400, 'TOKEN_INVALIDO');
  });

  it('el link de activación es de un solo uso', async () => {
    const email = emailUnico('alta');
    await alta({ nombre: 'Lía', apellido: 'Sosa', email, perfil: 'DISENADOR' });
    const { token } = ctx.dobles.notificador.ultimo(email, 'INVITACION').datos;

    await ctx
      .http()
      .post('/api/v1/auth/activar')
      .send({ token, password: 'mi-clave-nueva-1' })
      .expect(204);
    const res = await ctx
      .http()
      .post('/api/v1/auth/activar')
      .send({ token, password: 'otra-clave-nueva' });
    esProblema(res, 400, 'TOKEN_INVALIDO');
  });

  it('exige una contraseña de al menos 10 caracteres al activar', async () => {
    const email = emailUnico('alta');
    await alta({ nombre: 'Lía', apellido: 'Sosa', email, perfil: 'DISENADOR' });
    const { token } = ctx.dobles.notificador.ultimo(email, 'INVITACION').datos;

    esProblema(
      await ctx
        .http()
        .post('/api/v1/auth/activar')
        .send({ token, password: 'corta' }),
      400,
      'VALIDACION',
    );
  });

  it('rechaza un email ya registrado, sin distinguir mayúsculas (CA-1.2)', async () => {
    const email = emailUnico('alta');
    await alta({
      nombre: 'Lía',
      apellido: 'Sosa',
      email,
      perfil: 'DISENADOR',
    }).expect(201);

    const res = await alta({
      nombre: 'Otra',
      apellido: 'Persona',
      email: email.toUpperCase(),
      perfil: 'ADMINISTRACION',
    });
    esProblema(res, 409, 'EMAIL_DUPLICADO');
  });

  it('al crear un Contratista crea también su legajo vacío (CA-1.3)', async () => {
    const res = await alta({
      nombre: 'Juan',
      apellido: 'Pérez',
      email: emailUnico('cont'),
      perfil: 'CONTRATISTA',
    });
    expect(ctx.dobles.legajos.creados).toContain(res.body.id);
  });

  it('al crear un Diseñador también crea su legajo vacío (010 CA-1.4)', async () => {
    const res = await alta({
      nombre: 'Lía',
      apellido: 'Sosa',
      email: emailUnico('dis'),
      perfil: 'DISENADOR',
    });
    expect(ctx.dobles.legajos.creados).toContain(res.body.id);
  });

  it('no crea legajo para otros perfiles', async () => {
    const res = await alta({
      nombre: 'Ana',
      apellido: 'Gómez',
      email: emailUnico('adm'),
      perfil: 'ADMINISTRACION',
    });
    expect(ctx.dobles.legajos.creados).not.toContain(res.body.id);
  });

  it('registra el alta en la auditoría (CA-1.4)', async () => {
    const res = await alta({
      nombre: 'Lía',
      apellido: 'Sosa',
      email: emailUnico('aud'),
      perfil: 'DISENADOR',
    });

    const registro = await ctx.prisma.registroAuditoria.findFirst({
      where: { accion: 'USUARIO_ALTA', entidadId: res.body.id },
    });
    expect(registro?.usuarioId).toBe(sis.usuarioId);
  });

  it.each(['CLIENTE', 'CONTACTO', 'SISTEMA'])(
    'no da de alta cuentas %s',
    async (perfil) => {
      esProblema(
        await alta({ nombre: 'X', apellido: 'Y', email: emailUnico(), perfil }),
        400,
        'VALIDACION',
      );
    },
  );

  it('valida los datos obligatorios', async () => {
    esProblema(
      await alta({ nombre: '', email: 'no-es-email', perfil: 'DISENADOR' }),
      400,
      'VALIDACION',
    );
  });

  it('lista las cuentas para Sis', async () => {
    const email = emailUnico('lista');
    await alta({ nombre: 'Lía', apellido: 'Sosa', email, perfil: 'DISENADOR' });

    const res = await ctx
      .http()
      .get('/api/v1/usuarios')
      .set(sis.auth)
      .expect(200);
    expect(res.body.items.map((u: { email: string }) => u.email)).toContain(
      email,
    );
  });

  it('solo Sis da de alta (regla de negocio 1)', async () => {
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    esProblema(
      await alta(
        {
          nombre: 'X',
          apellido: 'Y',
          email: emailUnico(),
          perfil: 'DISENADOR',
        },
        arq,
      ),
      403,
      'SIN_PERMISO',
    );
  });

  it('sin sesión responde 401', async () => {
    const res = await ctx.http().post('/api/v1/usuarios').send({
      nombre: 'X',
      apellido: 'Y',
      email: emailUnico(),
      perfil: 'DISENADOR',
    });
    esProblema(res, 401, 'NO_AUTENTICADO');
  });
});
