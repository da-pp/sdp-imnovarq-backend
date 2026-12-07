// T019 · RF-10: auditoría.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { CLAVE, crearUsuario, emailUnico } from './apoyo/datos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

type Registro = {
  id: string;
  fecha: string;
  usuarioId: string | null;
  ip: string | null;
  userAgent: string | null;
  accion: string;
  entidad: string | null;
  entidadId: string | null;
  obraId: string | null;
  detalle: unknown;
};

describe('Auditoría (RF-10)', () => {
  let ctx: Contexto;
  let sis: Sesion;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    sis = await sesionComo(ctx, 'SISTEMA');
  });

  afterAll(async () => {
    await ctx.cerrar();
  });

  const consultar = (
    query: Record<string, string | number>,
    sesion: Sesion = sis,
  ) => ctx.http().get('/api/v1/auditoria').query(query).set(sesion.auth);

  describe('qué se registra (CA-10.1)', () => {
    it('login exitoso con fecha, usuario, IP y User-Agent', async () => {
      const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      await ctx
        .http()
        .post('/api/v1/auth/login')
        .set('User-Agent', 'pruebas/1.0')
        .send({ email: u.email, password: CLAVE })
        .expect(200);

      const res = await consultar({ usuarioId: u.id, accion: 'LOGIN' }).expect(
        200,
      );
      const registro: Registro = res.body.items[0];
      expect(registro).toMatchObject({
        usuarioId: u.id,
        accion: 'LOGIN',
        userAgent: 'pruebas/1.0',
      });
      expect(registro.ip).toMatch(/127\.0\.0\.1|::1|::ffff:127\.0\.0\.1/);
      expect(new Date(registro.fecha).getTime()).not.toBeNaN();
    });

    it('login fallido, también con email inexistente, sin guardar la contraseña', async () => {
      const email = emailUnico('nadie');
      await ctx
        .http()
        .post('/api/v1/auth/login')
        .send({ email, password: 'clave-secreta-mala' });

      const res = await consultar({ accion: 'LOGIN_FALLIDO' }).expect(200);
      const registro: Registro = res.body.items.find((r: Registro) =>
        JSON.stringify(r.detalle).includes(email),
      );
      expect(registro).toBeDefined();
      expect(JSON.stringify(registro)).not.toContain('clave-secreta-mala');
    });

    it('logout', async () => {
      const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      const s = await iniciarSesion(ctx, u.email);
      await ctx
        .http()
        .post('/api/v1/auth/logout')
        .set('Cookie', s.cookieRefresh!)
        .expect(204);

      expect(
        (await consultar({ usuarioId: u.id, accion: 'LOGOUT' })).body.items,
      ).toHaveLength(1);
    });

    it('configuración del 2FA', async () => {
      const u = await crearUsuario(ctx, { perfil: 'ADMINISTRACION' });
      await iniciarSesion(ctx, u.email); // configura 2FA por email en el primer ingreso

      expect(
        (await consultar({ usuarioId: u.id, accion: 'DOSFA_CONFIGURADO' })).body
          .items,
      ).toHaveLength(1);
    });

    it('altas, bloqueos y bajas hechos por Sis', async () => {
      const alta = await ctx
        .http()
        .post('/api/v1/usuarios')
        .set(sis.auth)
        .send({
          nombre: 'A',
          apellido: 'B',
          email: emailUnico(),
          perfil: 'DISENADOR',
        })
        .expect(201);
      const id = alta.body.id;
      await ctx
        .http()
        .post(`/api/v1/usuarios/${id}/bloquear`)
        .set(sis.auth)
        .expect(200);
      await ctx
        .http()
        .post(`/api/v1/usuarios/${id}/desbloquear`)
        .set(sis.auth)
        .expect(200);
      await ctx
        .http()
        .post(`/api/v1/usuarios/${id}/baja`)
        .set(sis.auth)
        .expect(200);

      const res = await consultar({
        usuarioId: sis.usuarioId,
        limit: 100,
      }).expect(200);
      const deEseUsuario = res.body.items
        .filter((r: Registro) => r.entidadId === id)
        .map((r: Registro) => r.accion);
      expect(deEseUsuario).toEqual(
        expect.arrayContaining([
          'USUARIO_ALTA',
          'USUARIO_BLOQUEO',
          'USUARIO_DESBLOQUEO',
          'USUARIO_BAJA',
        ]),
      );
    });
  });

  describe('filtros (CA-10.2)', () => {
    it('por obra', async () => {
      const obraId = randomUUID();
      await ctx.prisma.registroAuditoria.create({
        data: { accion: 'OBRA_PRUEBA', obraId },
      });
      await ctx.prisma.registroAuditoria.create({
        data: { accion: 'OBRA_PRUEBA', obraId: randomUUID() },
      });

      const res = await consultar({ obraId }).expect(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].obraId).toBe(obraId);
    });

    it('por rango de fechas', async () => {
      const antiguo = new Date('2020-01-15T12:00:00Z');
      const accion = `RANGO_${randomUUID().slice(0, 8)}`;
      await ctx.prisma.registroAuditoria.create({
        data: { accion, fecha: antiguo },
      });
      await ctx.prisma.registroAuditoria.create({ data: { accion } });

      const res = await consultar({
        accion,
        desde: '2020-01-01T00:00:00Z',
        hasta: '2020-02-01T00:00:00Z',
      }).expect(200);
      expect(res.body.items).toHaveLength(1);
      expect(new Date(res.body.items[0].fecha).toISOString()).toBe(
        antiguo.toISOString(),
      );
    });

    it('pagina por cursor, de lo más nuevo a lo más viejo', async () => {
      const accion = `PAGINA_${randomUUID().slice(0, 8)}`;
      for (let i = 0; i < 5; i++) {
        await ctx.prisma.registroAuditoria.create({
          data: { accion, fecha: new Date(Date.UTC(2021, 0, i + 1)) },
        });
      }

      const p1 = await consultar({ accion, limit: 2 }).expect(200);
      expect(p1.body.items).toHaveLength(2);
      expect(p1.body.siguienteCursor).toEqual(expect.any(String));
      const p2 = await consultar({
        accion,
        limit: 2,
        cursor: p1.body.siguienteCursor,
      }).expect(200);
      const p3 = await consultar({
        accion,
        limit: 2,
        cursor: p2.body.siguienteCursor,
      }).expect(200);

      const fechas = [...p1.body.items, ...p2.body.items, ...p3.body.items].map(
        (r: Registro) => r.fecha,
      );
      expect(fechas).toHaveLength(5);
      expect([...fechas].sort().reverse()).toEqual(fechas);
      expect(p3.body.siguienteCursor).toBeNull();
    });

    it('valida los filtros', async () => {
      esProblema(await consultar({ desde: 'ayer' }), 400, 'VALIDACION');
    });
  });

  describe('quién la consulta', () => {
    it('la Arquitecta ve solo los cambios de permisos', async () => {
      const arq = await sesionComo(ctx, 'ARQUITECTA');
      await ctx.prisma.registroAuditoria.create({
        data: { accion: 'PERMISO_CAMBIADO' },
      });

      const res = await consultar({}, arq).expect(200);
      expect(res.body.items.length).toBeGreaterThan(0);
      for (const r of res.body.items) expect(r.accion).toMatch(/^PERMISO_/);
    });

    it('la Arquitecta no puede pedir otras acciones', async () => {
      const arq = await sesionComo(ctx, 'ARQUITECTA');
      esProblema(await consultar({ accion: 'LOGIN' }, arq), 403, 'SIN_PERMISO');
    });

    it.each(['ADMINISTRACION', 'DISENADOR', 'CLIENTE', 'CONTRATISTA'] as const)(
      '%s no accede',
      async (perfil) => {
        const s = await sesionComo(ctx, perfil);
        esProblema(await consultar({}, s), 403, 'SIN_PERMISO');
      },
    );
  });

  describe('inmutable (CA-10.3)', () => {
    it.each(['put', 'patch', 'delete'] as const)(
      'no hay forma de %s un registro por la API',
      async (metodo) => {
        const registro = await ctx.prisma.registroAuditoria.create({
          data: { accion: 'INMUTABLE' },
        });
        const res = await ctx
          .http()
          [metodo](`/api/v1/auditoria/${registro.id}`)
          .set(sis.auth)
          .send({ accion: 'X' });
        expect([404, 405]).toContain(res.status);
        expect(
          (
            await ctx.prisma.registroAuditoria.findUniqueOrThrow({
              where: { id: registro.id },
            })
          ).accion,
        ).toBe('INMUTABLE');
      },
    );
  });
});
