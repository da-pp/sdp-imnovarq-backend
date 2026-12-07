// T011 · RF-3: login local, bloqueo temporal, cuentas inhabilitadas y refresh rotativo.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { CLAVE, crearUsuario, emailUnico } from './apoyo/datos.js';
import { cookieRefresh } from './apoyo/sesion.js';

const MINUTO = 60_000;

describe('Login local (RF-3)', () => {
  let ctx: Contexto;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
  });

  afterAll(async () => {
    await ctx.cerrar();
  });

  const login = (email: string, password: string) =>
    ctx.http().post('/api/v1/auth/login').send({ email, password });

  describe('credenciales', () => {
    it('con credenciales válidas devuelve la sesión y el refresh en cookie httpOnly (CA-3.1, CA-3.4)', async () => {
      const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      const res = await login(u.email, CLAVE);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        accessToken: expect.any(String),
        expiraEn: expect.any(Number),
        usuario: {
          id: u.id,
          nombre: u.nombre,
          apellido: u.apellido,
          perfil: 'DISENADOR',
          dosfaConfigurado: false,
        },
      });
      expect(res.body).not.toHaveProperty('refreshToken');
      const cookie = (res.headers['set-cookie'] as unknown as string[]).find(
        (c) => c.startsWith('refresh='),
      )!;
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
      expect(cookie).toMatch(/Path=\/api\/v1\/auth/i);
    });

    it('el access token da acceso a la API', async () => {
      const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      const { body } = await login(u.email, CLAVE);
      const yo = await ctx
        .http()
        .get('/api/v1/yo')
        .set('Authorization', `Bearer ${body.accessToken}`)
        .expect(200);
      expect(yo.body.id).toBe(u.id);
    });

    it('la app recibe el refresh en el cuerpo, sin cookie (Constitución V)', async () => {
      const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      const res = await ctx
        .http()
        .post('/api/v1/auth/login')
        .set('X-Cliente', 'app')
        .send({ email: u.email, password: CLAVE })
        .expect(200);
      expect(res.body.refreshToken).toEqual(expect.any(String));
      expect(cookieRefresh(res)).toBeUndefined();
    });

    it('contraseña incorrecta y email inexistente responden igual (CA-3.2)', async () => {
      const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      const malaClave = await login(u.email, 'clave-equivocada');
      const noExiste = await login(emailUnico('nadie'), 'clave-equivocada');

      esProblema(malaClave, 401, 'CREDENCIALES_INVALIDAS');
      esProblema(noExiste, 401, 'CREDENCIALES_INVALIDAS');
      const { instance: _a, ...cuerpo1 } = malaClave.body;
      const { instance: _b, ...cuerpo2 } = noExiste.body;
      expect(cuerpo1).toEqual(cuerpo2);
    });

    it('una cuenta invitada (sin contraseña) no entra', async () => {
      const u = await crearUsuario(ctx, {
        perfil: 'DISENADOR',
        estado: 'INVITADA',
        password: null,
      });
      esProblema(await login(u.email, CLAVE), 401, 'CREDENCIALES_INVALIDAS');
    });
  });

  describe('bloqueo temporal (CA-3.2)', () => {
    it('tras 5 fallos en 15 minutos bloquea la cuenta 15 minutos, aun con la clave correcta', async () => {
      const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      for (let i = 0; i < 5; i++)
        await login(u.email, 'clave-equivocada').expect(401);

      const res = await login(u.email, CLAVE);
      esProblema(res, 423, 'CUENTA_BLOQUEADA');
      expect(new Date(res.body.bloqueadaHasta).getTime()).toBeGreaterThan(
        ctx.dobles.reloj.ahora().getTime(),
      );

      ctx.dobles.reloj.avanzar(16 * MINUTO);
      await login(u.email, CLAVE).expect(200);
    });

    it('fallos separados por más de 15 minutos no se acumulan', async () => {
      const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      for (let i = 0; i < 4; i++)
        await login(u.email, 'clave-equivocada').expect(401);
      ctx.dobles.reloj.avanzar(16 * MINUTO);
      await login(u.email, 'clave-equivocada').expect(401);

      await login(u.email, CLAVE).expect(200);
    });

    it('también bloquea emails inexistentes, para no revelar qué cuentas existen', async () => {
      const email = emailUnico('nadie');
      for (let i = 0; i < 5; i++)
        await login(email, 'clave-equivocada').expect(401);
      esProblema(
        await login(email, 'clave-equivocada'),
        423,
        'CUENTA_BLOQUEADA',
      );
    });
  });

  describe('cuentas inhabilitadas (CA-3.3)', () => {
    it.each(['BLOQUEADA', 'BAJA'] as const)(
      'una cuenta %s no entra y se le pide contactar al estudio',
      async (estado) => {
        const u = await crearUsuario(ctx, { perfil: 'DISENADOR', estado });
        const res = await login(u.email, CLAVE);
        esProblema(res, 403, 'CUENTA_INHABILITADA');
        expect(res.body.detail).toMatch(/estudio/i);
      },
    );

    it.each(['BLOQUEADA', 'BAJA'] as const)(
      'con clave incorrecta una cuenta %s no revela su estado',
      async (estado) => {
        const u = await crearUsuario(ctx, { perfil: 'DISENADOR', estado });
        esProblema(
          await login(u.email, 'clave-equivocada'),
          401,
          'CREDENCIALES_INVALIDAS',
        );
      },
    );
  });

  describe('refresh rotativo (CA-3.4)', () => {
    async function sesionWeb() {
      const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      const res = await login(u.email, CLAVE).expect(200);
      return cookieRefresh(res)!;
    }

    const refrescar = (cookie: string) =>
      ctx.http().post('/api/v1/auth/refresh').set('Cookie', cookie);

    it('renueva la sesión y rota el refresh', async () => {
      const cookie = await sesionWeb();
      const res = await refrescar(cookie).expect(200);

      expect(res.body.accessToken).toEqual(expect.any(String));
      const nueva = cookieRefresh(res);
      expect(nueva).toBeDefined();
      expect(nueva).not.toBe(cookie);
    });

    it('reusar un refresh ya rotado revoca toda la familia', async () => {
      const original = await sesionWeb();
      const rotada = cookieRefresh(await refrescar(original).expect(200))!;

      esProblema(await refrescar(original), 401, 'NO_AUTENTICADO');
      esProblema(await refrescar(rotada), 401, 'NO_AUTENTICADO');
    });

    it('la app renueva con el refresh en el cuerpo', async () => {
      const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      const inicio = await ctx
        .http()
        .post('/api/v1/auth/login')
        .set('X-Cliente', 'app')
        .send({ email: u.email, password: CLAVE });

      const res = await ctx
        .http()
        .post('/api/v1/auth/refresh')
        .set('X-Cliente', 'app')
        .send({ refreshToken: inicio.body.refreshToken })
        .expect(200);
      expect(res.body.refreshToken).not.toBe(inicio.body.refreshToken);
    });

    it('sin refresh responde 401', async () => {
      esProblema(
        await ctx.http().post('/api/v1/auth/refresh'),
        401,
        'NO_AUTENTICADO',
      );
    });

    it('cerrar sesión revoca el refresh', async () => {
      const cookie = await sesionWeb();
      await ctx
        .http()
        .post('/api/v1/auth/logout')
        .set('Cookie', cookie)
        .expect(204);
      esProblema(await refrescar(cookie), 401, 'NO_AUTENTICADO');
    });
  });
});
