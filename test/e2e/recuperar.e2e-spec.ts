// T014 · RF-5: recuperar contraseña.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { CLAVE, crearUsuario, emailUnico } from './apoyo/datos.js';
import { TokensService } from '../../src/modules/auth/tokens.service.js';
import { iniciarSesion } from './apoyo/sesion.js';

const MINUTO = 60_000;
const NUEVA = 'clave-nueva-de-prueba';

describe('Recuperar contraseña (RF-5)', () => {
  let ctx: Contexto;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
  });

  afterAll(async () => {
    await ctx.cerrar();
  });

  const recuperar = (email: string) =>
    ctx.http().post('/api/v1/auth/recuperar').send({ email });
  const restablecer = (token: unknown, password = NUEVA) =>
    ctx.http().post('/api/v1/auth/restablecer').send({ token, password });

  async function pedirLink() {
    const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    await recuperar(u.email).expect(202);
    return {
      u,
      token: ctx.dobles.notificador.ultimo(u.email, 'RECUPERACION').datos.token,
    };
  }

  it('siempre responde lo mismo, exista o no la cuenta (CA-5.1)', async () => {
    const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const existe = await recuperar(u.email);
    const noExiste = await recuperar(emailUnico('nadie'));

    expect(existe.status).toBe(202);
    expect(noExiste.status).toBe(202);
    expect(existe.body).toEqual(noExiste.body);
  });

  it('solo envía el link si la cuenta existe', async () => {
    const email = emailUnico('nadie');
    await recuperar(email).expect(202);
    expect(ctx.dobles.notificador.de(email)).toHaveLength(0);
  });

  it('con el link elige una contraseña nueva y entra con ella', async () => {
    const { u, token } = await pedirLink();

    await restablecer(token).expect(204);

    await ctx
      .http()
      .post('/api/v1/auth/login')
      .send({ email: u.email, password: NUEVA })
      .expect(200);
    esProblema(
      await ctx
        .http()
        .post('/api/v1/auth/login')
        .send({ email: u.email, password: CLAVE }),
      401,
      'CREDENCIALES_INVALIDAS',
    );
  });

  it('el link es de un solo uso (CA-5.2)', async () => {
    const { token } = await pedirLink();
    await restablecer(token).expect(204);
    esProblema(
      await restablecer(token, 'otra-clave-nueva-2'),
      400,
      'TOKEN_INVALIDO',
    );
  });

  it('el link vence a la hora (CA-5.2)', async () => {
    const { token } = await pedirLink();
    ctx.dobles.reloj.avanzar(61 * MINUTO);
    esProblema(await restablecer(token), 400, 'TOKEN_INVALIDO');
  });

  it('al cambiarla se cierran las demás sesiones (CA-5.2)', async () => {
    const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const sesion = await iniciarSesion(ctx, u.email);
    await recuperar(u.email);
    const { token } = ctx.dobles.notificador.ultimo(
      u.email,
      'RECUPERACION',
    ).datos;

    await restablecer(token).expect(204);

    esProblema(
      await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('Cookie', sesion.cookieRefresh!),
      401,
      'NO_AUTENTICADO',
    );
  });

  it('exige al menos 10 caracteres', async () => {
    const { token } = await pedirLink();
    esProblema(await restablecer(token, 'corta'), 400, 'VALIDACION');
  });

  it('rechaza un token inexistente', async () => {
    esProblema(await restablecer('no-existe'), 400, 'TOKEN_INVALIDO');
  });

  // T070 · N30: cambiar la contraseña y cerrar las sesiones es una sola operación.
  it('si no se pueden cerrar las sesiones, la contraseña no cambia', async () => {
    const { u, token } = await pedirLink();
    const espia = vi
      .spyOn(ctx.app.get(TokensService), 'revocarTodas')
      .mockRejectedValueOnce(new Error('falla la base de sesiones'));
    try {
      expect((await restablecer(token)).status).toBe(500);
    } finally {
      espia.mockRestore();
    }
    await ctx
      .http()
      .post('/api/v1/auth/login')
      .send({ email: u.email, password: CLAVE })
      .expect(200);
  });
});
