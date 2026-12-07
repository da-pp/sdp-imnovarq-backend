// T012 · RF-3 (CA-3.5, CA-3.6): login con Google para clientes y contactos.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { arquitecta, crearUsuario, emailUnico } from './apoyo/datos.js';
import type { PerfilGoogle } from './apoyo/dobles.js';
import { iniciarSesion } from './apoyo/sesion.js';

describe('Login con Google (CA-3.5, CA-3.6)', () => {
  let ctx: Contexto;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
  });

  afterAll(async () => {
    await ctx.cerrar();
  });

  function tokenGoogle(datos: Partial<PerfilGoogle> & { email: string }) {
    const idToken = `google-${randomUUID()}`;
    ctx.dobles.google.registrar(idToken, {
      sub: `sub-${randomUUID()}`,
      emailVerificado: true,
      nombre: 'Carla',
      apellido: 'Ruiz',
      foto: 'https://foto/carla.jpg',
      ...datos,
    });
    return idToken;
  }

  const google = (datos: Record<string, unknown>) =>
    ctx.http().post('/api/v1/auth/google').send(datos);

  it.each(['CLIENTE', 'CONTACTO'] as const)(
    'un %s entra con Google si el email coincide',
    async (perfil) => {
      const u = await crearUsuario(ctx, { perfil });
      const res = await google({ idToken: tokenGoogle({ email: u.email }) });

      expect(res.status).toBe(200);
      expect(res.body.usuario.id).toBe(u.id);
    },
  );

  it('vincula la cuenta de Google al usuario la primera vez', async () => {
    const u = await crearUsuario(ctx, { perfil: 'CLIENTE' });
    const idToken = tokenGoogle({ email: u.email, sub: `sub-${u.id}` });

    await google({ idToken }).expect(200);
    expect(
      (await ctx.prisma.usuario.findUniqueOrThrow({ where: { id: u.id } }))
        .googleSub,
    ).toBe(`sub-${u.id}`);
  });

  it('no entra con un email que Google no verificó', async () => {
    const u = await crearUsuario(ctx, { perfil: 'CLIENTE' });
    esProblema(
      await google({
        idToken: tokenGoogle({ email: u.email, emailVerificado: false }),
      }),
      401,
      'CREDENCIALES_INVALIDAS',
    );
  });

  it('rechaza un id_token inválido', async () => {
    esProblema(
      await google({ idToken: 'falso' }),
      401,
      'CREDENCIALES_INVALIDAS',
    );
  });

  it.each([
    'ARQUITECTA',
    'ADMINISTRACION',
    'DISENADOR',
    'CONTRATISTA',
    'SISTEMA',
  ] as const)(
    'un perfil interno (%s) no puede entrar con Google',
    async (perfil) => {
      // La Arquitecta activa es única en la base: se usa la compartida.
      const u =
        perfil === 'ARQUITECTA'
          ? await arquitecta(ctx)
          : await crearUsuario(ctx, { perfil });
      esProblema(
        await google({ idToken: tokenGoogle({ email: u.email }) }),
        403,
        'SIN_PERMISO',
      );
    },
  );

  it('sin cuenta y sin presupuesto aceptado no crea nada', async () => {
    const email = emailUnico('nuevo');
    esProblema(
      await google({ idToken: tokenGoogle({ email }) }),
      401,
      'CREDENCIALES_INVALIDAS',
    );
    expect(
      await ctx.prisma.usuario.findUnique({ where: { email } }),
    ).toBeNull();
  });

  it('sin cuenta y desde un presupuesto aceptado crea la cuenta con los datos de Google (CA-3.5)', async () => {
    const email = emailUnico('nuevo');
    const presupuestoId = randomUUID();
    ctx.dobles.presupuestos.aceptado('pres-google', presupuestoId);

    const res = await google({
      idToken: tokenGoogle({ email, nombre: 'Carla', apellido: 'Ruiz' }),
      tokenPresupuesto: 'pres-google',
    });

    expect(res.status).toBe(201);
    const u = await ctx.prisma.usuario.findUniqueOrThrow({ where: { email } });
    expect(u).toMatchObject({
      perfil: 'CLIENTE',
      estado: 'ACTIVA',
      nombre: 'Carla',
      apellido: 'Ruiz',
      passwordHash: null,
    });
    expect(u.googleSub).toBeTruthy();
    expect(ctx.dobles.presupuestos.vinculos).toContainEqual({
      presupuestoId,
      usuarioId: u.id,
    });
    expect(ctx.dobles.clientes.llamadas).toContainEqual(
      expect.objectContaining({ usuarioId: u.id, presupuestoId }),
    );
  });

  describe('vincular y desvincular desde Mi perfil (CA-3.6)', () => {
    it('un cliente con contraseña vincula y desvincula Google', async () => {
      const u = await crearUsuario(ctx, { perfil: 'CLIENTE' });
      const sesion = await iniciarSesion(ctx, u.email);

      await ctx
        .http()
        .post('/api/v1/yo/vincular-google')
        .set(sesion.auth)
        .send({ idToken: tokenGoogle({ email: u.email }) })
        .expect(200);
      expect(
        (await ctx.prisma.usuario.findUniqueOrThrow({ where: { id: u.id } }))
          .googleSub,
      ).toBeTruthy();

      await ctx
        .http()
        .delete('/api/v1/yo/vincular-google')
        .set(sesion.auth)
        .expect(204);
      expect(
        (await ctx.prisma.usuario.findUniqueOrThrow({ where: { id: u.id } }))
          .googleSub,
      ).toBeNull();
    });

    it('no puede desvincular Google si es su único método de ingreso', async () => {
      const email = emailUnico('solo-google');
      const sub = `sub-${randomUUID()}`;
      await crearUsuario(ctx, {
        perfil: 'CLIENTE',
        email,
        password: null,
        googleSub: sub,
      });
      const entrada = await google({
        idToken: tokenGoogle({ email, sub }),
      }).expect(200);

      const res = await ctx
        .http()
        .delete('/api/v1/yo/vincular-google')
        .set('Authorization', `Bearer ${entrada.body.accessToken}`);
      esProblema(res, 409, 'METODO_INGRESO_UNICO');
    });
  });
});
