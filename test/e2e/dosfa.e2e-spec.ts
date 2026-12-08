// T013 · RF-4: 2FA obligatorio para Arquitecta, Administración y Sis; opcional para el resto.
import { generateSync } from 'otplib';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { arquitecta, CLAVE, crearUsuario } from './apoyo/datos.js';
import { iniciarSesion, sesionComo } from './apoyo/sesion.js';

const MINUTO = 60_000;

describe('Doble factor (RF-4)', () => {
  let ctx: Contexto;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
  });

  afterAll(async () => {
    await ctx.cerrar();
  });

  const login = (email: string) =>
    ctx.http().post('/api/v1/auth/login').send({ email, password: CLAVE });

  describe('obligatorio (CA-4.1)', () => {
    it.each(['ADMINISTRACION', 'SISTEMA'] as const)(
      'en el primer ingreso un perfil %s debe configurar 2FA antes de entrar',
      async (perfil) => {
        const u = await crearUsuario(ctx, { perfil });
        const res = await login(u.email);

        esProblema(res, 401, 'DOSFA_REQUERIDO');
        expect(res.body).toMatchObject({
          desafio: expect.any(String),
          configurar: true,
        });
        expect(res.body).not.toHaveProperty('accessToken');
      },
    );

    it('la Arquitecta con 2FA configurado debe ingresar el código', async () => {
      const arq = await arquitecta(ctx);
      const res = await login(arq.email);
      esProblema(res, 401, 'DOSFA_REQUERIDO');
      expect(res.body).toMatchObject({
        desafio: expect.any(String),
        metodo: 'EMAIL',
      });
      expect(res.body.configurar).toBeUndefined();
    });

    it('configura TOTP con app autenticadora y entra con el código', async () => {
      const u = await crearUsuario(ctx, { perfil: 'ADMINISTRACION' });
      const { desafio } = (await login(u.email)).body;

      const conf = await ctx
        .http()
        .post('/api/v1/auth/2fa/configurar')
        .send({ desafio, metodo: 'TOTP' })
        .expect(200);
      expect(conf.body).toMatchObject({
        secreto: expect.any(String),
        otpauthUrl: expect.stringMatching(/^otpauth:\/\/totp\//),
      });

      const res = await ctx
        .http()
        .post('/api/v1/auth/2fa/verificar')
        .send({ desafio, codigo: generateSync({ secret: conf.body.secreto }) })
        .expect(200);
      expect(res.body.usuario).toMatchObject({
        id: u.id,
        dosfaConfigurado: true,
      });

      // En el próximo ingreso ya no pide configurar.
      const otra = await login(u.email);
      expect(otra.body).toMatchObject({
        codigo: 'DOSFA_REQUERIDO',
        metodo: 'TOTP',
      });
    });

    it('guarda el secreto TOTP cifrado, no en claro', async () => {
      const u = await crearUsuario(ctx, { perfil: 'ADMINISTRACION' });
      const { desafio } = (await login(u.email)).body;
      const conf = await ctx
        .http()
        .post('/api/v1/auth/2fa/configurar')
        .send({ desafio, metodo: 'TOTP' });
      await ctx
        .http()
        .post('/api/v1/auth/2fa/verificar')
        .send({ desafio, codigo: generateSync({ secret: conf.body.secreto }) });

      const guardado = await ctx.prisma.usuario.findUniqueOrThrow({
        where: { id: u.id },
      });
      expect(guardado.totpSecret).toBeTruthy();
      expect(guardado.totpSecret).not.toContain(conf.body.secreto);
    });

    it('configura 2FA por email: envía el código y entra con él', async () => {
      const u = await crearUsuario(ctx, { perfil: 'SISTEMA' });
      const { desafio } = (await login(u.email)).body;

      await ctx
        .http()
        .post('/api/v1/auth/2fa/configurar')
        .send({ desafio, metodo: 'EMAIL' })
        .expect(200);
      const { codigo } = ctx.dobles.notificador.ultimo(
        u.email,
        'CODIGO_DOSFA',
      ).datos;

      await ctx
        .http()
        .post('/api/v1/auth/2fa/verificar')
        .send({ desafio, codigo })
        .expect(200);
    });

    it('un código incorrecto no da la sesión', async () => {
      const u = await crearUsuario(ctx, {
        perfil: 'SISTEMA',
        dosfaEmail: true,
      });
      const { desafio } = (await login(u.email)).body;
      esProblema(
        await ctx
          .http()
          .post('/api/v1/auth/2fa/verificar')
          .send({ desafio, codigo: '000000' }),
        401,
        'CODIGO_INVALIDO',
      );
    });

    it('el desafío vence a los 5 minutos', async () => {
      const u = await crearUsuario(ctx, {
        perfil: 'SISTEMA',
        dosfaEmail: true,
      });
      const { desafio } = (await login(u.email)).body;
      const { codigo } = ctx.dobles.notificador.ultimo(
        u.email,
        'CODIGO_DOSFA',
      ).datos;

      ctx.dobles.reloj.avanzar(6 * MINUTO);
      esProblema(
        await ctx
          .http()
          .post('/api/v1/auth/2fa/verificar')
          .send({ desafio, codigo }),
        401,
        'CODIGO_INVALIDO',
      );
    });

    it('el perfil obligado no puede desactivar el 2FA', async () => {
      const sesion = await sesionComo(ctx, 'ADMINISTRACION');
      esProblema(
        await ctx.http().delete('/api/v1/yo/2fa').set(sesion.auth),
        403,
        'SIN_PERMISO',
      );
    });
  });

  describe('opcional (CA-4.2)', () => {
    it.each(['DISENADOR', 'CONTRATISTA', 'CLIENTE'] as const)(
      'un perfil %s entra sin 2FA',
      async (perfil) => {
        const u = await crearUsuario(ctx, { perfil });
        await login(u.email).expect(200);
      },
    );

    it('lo activa desde Mi perfil y desde ahí se le pide en cada ingreso', async () => {
      const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      const sesion = await iniciarSesion(ctx, u.email);

      await ctx
        .http()
        .post('/api/v1/yo/2fa')
        .set(sesion.auth)
        .send({ metodo: 'EMAIL' })
        .expect(200);
      esProblema(await login(u.email), 401, 'DOSFA_REQUERIDO');
    });

    it('lo puede desactivar', async () => {
      const u = await crearUsuario(ctx, {
        perfil: 'DISENADOR',
        dosfaEmail: true,
      });
      const sesion = await iniciarSesion(ctx, u.email);

      await ctx.http().delete('/api/v1/yo/2fa').set(sesion.auth).expect(204);
      await login(u.email).expect(200);
    });
  });

  describe('reseteo por Sis (CA-4.3)', () => {
    it('Sis resetea el 2FA: queda en la auditoría y se avisa al usuario por email', async () => {
      const sis = await sesionComo(ctx, 'SISTEMA');
      const u = await crearUsuario(ctx, {
        perfil: 'ADMINISTRACION',
        dosfaEmail: true,
      });

      await ctx
        .http()
        .post(`/api/v1/usuarios/${u.id}/resetear-2fa`)
        .set(sis.auth)
        .expect(200);

      expect(
        (await ctx.prisma.usuario.findUniqueOrThrow({ where: { id: u.id } }))
          .dosfaMetodo,
      ).toBeNull();
      expect(
        ctx.dobles.notificador.de(u.email, 'DOSFA_RESETEADO'),
      ).toHaveLength(1);
      const registro = await ctx.prisma.registroAuditoria.findFirst({
        where: { accion: 'DOSFA_RESETEADO', entidadId: u.id },
      });
      expect(registro?.usuarioId).toBe(sis.usuarioId);

      // En el próximo ingreso debe configurarlo de nuevo.
      expect((await login(u.email)).body).toMatchObject({
        codigo: 'DOSFA_REQUERIDO',
        configurar: true,
      });
    });

    it('solo Sis puede resetear', async () => {
      const arq = await sesionComo(ctx, 'ARQUITECTA');
      const u = await crearUsuario(ctx, {
        perfil: 'ADMINISTRACION',
        dosfaEmail: true,
      });
      esProblema(
        await ctx
          .http()
          .post(`/api/v1/usuarios/${u.id}/resetear-2fa`)
          .set(arq.auth),
        403,
        'SIN_PERMISO',
      );
    });
  });

  // T043 · R4: tope de códigos fallidos por desafío y bloqueo por usuario.
  describe('tope de intentos del código (T043)', () => {
    const verificar = (desafio: string, codigo: string) =>
      ctx.http().post('/api/v1/auth/2fa/verificar').send({ desafio, codigo });

    async function desafioDe(email: string): Promise<string> {
      const res = await login(email);
      esProblema(res, 401, 'DOSFA_REQUERIDO');
      return res.body.desafio;
    }

    const codigoDe = (email: string) =>
      String(ctx.dobles.notificador.ultimo(email, 'CODIGO_DOSFA').datos.codigo);

    it('con 4 fallos todavía acepta el código correcto', async () => {
      const u = await crearUsuario(ctx, {
        perfil: 'DISENADOR',
        dosfaEmail: true,
      });
      const desafio = await desafioDe(u.email);
      for (let i = 0; i < 4; i++)
        esProblema(await verificar(desafio, '000000'), 401, 'CODIGO_INVALIDO');
      await verificar(desafio, codigoDe(u.email)).expect(200);
    });

    it('a los 5 fallos el desafío se invalida, aunque después llegue el código correcto', async () => {
      const u = await crearUsuario(ctx, {
        perfil: 'DISENADOR',
        dosfaEmail: true,
      });
      const desafio = await desafioDe(u.email);
      for (let i = 0; i < 5; i++)
        esProblema(await verificar(desafio, '000000'), 401, 'CODIGO_INVALIDO');
      esProblema(
        await verificar(desafio, codigoDe(u.email)),
        401,
        'CODIGO_INVALIDO',
      );
    });

    it('5 fallos de código en 15 minutos bloquean la cuenta 15 minutos, como CA-3.2', async () => {
      const u = await crearUsuario(ctx, {
        perfil: 'DISENADOR',
        dosfaEmail: true,
      });
      // repartidos en varios desafíos: el tope por desafío no alcanza
      for (let i = 0; i < 5; i++) {
        const desafio = await desafioDe(u.email);
        esProblema(await verificar(desafio, '000000'), 401, 'CODIGO_INVALIDO');
      }
      esProblema(await login(u.email), 423, 'CUENTA_BLOQUEADA');

      ctx.dobles.reloj.avanzar(16 * MINUTO);
      try {
        const desafio = await desafioDe(u.email);
        await verificar(desafio, codigoDe(u.email)).expect(200);
      } finally {
        ctx.dobles.reloj.avanzar(-16 * MINUTO);
      }
    });
  });
});
