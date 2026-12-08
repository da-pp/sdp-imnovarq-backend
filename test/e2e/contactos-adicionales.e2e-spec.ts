// T008 · RF-3: gestión de contactos adicionales desde la ficha del cliente.
// Qué ve y qué hace cada permiso es de 001/RF-8; acá se prueba sobre una ruta
// real de la 002 (N5 de la 001): la ficha que ve el contacto (CA-8.1).
import { randomUUID } from 'node:crypto';
import { TokensService } from '../../src/modules/auth/tokens.service.js';
import { PermisosService } from '../../src/modules/permisos/permisos.service.js';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import {
  CLAVE,
  crearCliente,
  crearClienteConCuenta,
  crearUsuario,
  emailUnico,
} from './apoyo/datos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Contactos adicionales desde la ficha (RF-3)', () => {
  let ctx: Contexto;
  let arq: Sesion;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  const agregar = (clienteId: string, datos: Record<string, unknown>) =>
    ctx
      .http()
      .post(`/api/v1/clientes/${clienteId}/contactos-adicionales`)
      .set(arq.auth)
      .send({
        nombre: 'Beto',
        apellido: 'Contacto',
        relacion: 'PAREJA',
        permiso: 'SOLO_LECTURA',
        ...datos,
      });
  const auditorias = (accion: string, entidadId: string) =>
    ctx.prisma.registroAuditoria.findMany({
      where: { accion, entidad: 'contacto-adicional', entidadId },
    });

  /** Alta por la API, activación con el link y sesión del contacto. */
  async function contactoActivo(
    clienteId: string,
    permiso: 'SOLO_LECTURA' | 'COMPLETO' = 'SOLO_LECTURA',
  ) {
    const email = emailUnico('contacto');
    const res = await agregar(clienteId, { email, permiso });
    expect(res.status).toBe(201);
    const { token } = ctx.dobles.notificador.ultimo(email, 'INVITACION').datos;
    const activado = await ctx
      .http()
      .post('/api/v1/auth/activar')
      .send({ token, password: CLAVE });
    expect(activado.status).toBe(204);
    return { vinculo: res.body, sesion: await iniciarSesion(ctx, email) };
  }

  describe('alta con invitación (CA-3.1, CA-3.2)', () => {
    it('crea el contacto invitado, le envía el link y audita el alta', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const email = emailUnico('invitado');
      const res = await agregar(ficha.id, { email, permiso: 'COMPLETO' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        nombre: 'Beto',
        apellido: 'Contacto',
        relacion: 'PAREJA',
        permiso: 'COMPLETO',
      });
      const usuario = await ctx.prisma.usuario.findUniqueOrThrow({
        where: { email },
      });
      expect(usuario).toMatchObject({ perfil: 'CONTACTO', estado: 'INVITADA' });
      expect(res.body.usuarioId).toBe(usuario.id);
      expect(
        ctx.dobles.notificador.ultimo(email, 'INVITACION').datos.token,
      ).toEqual(expect.any(String));
      const [registro] = await auditorias(
        'CONTACTO_ADICIONAL_ALTA',
        res.body.id,
      );
      expect(registro.detalle).toMatchObject({
        clienteId: ficha.id,
        permiso: 'COMPLETO',
      });
      expect(JSON.stringify(registro.detalle)).not.toContain(email);
    });

    it('un contacto que ya existe se vincula a otro cliente sin crear otra cuenta', async () => {
      const [a, b] = [
        (await crearClienteConCuenta(ctx)).ficha,
        (await crearClienteConCuenta(ctx)).ficha,
      ];
      const email = emailUnico('compartido');
      expect((await agregar(a.id, { email })).status).toBe(201);
      const res = await agregar(b.id, { email });
      expect(res.status).toBe(201);
      expect(await ctx.prisma.usuario.count({ where: { email } })).toBe(1);
      expect(
        await ctx.prisma.contactoAdicional.count({
          where: { usuarioId: res.body.usuarioId },
        }),
      ).toBe(2);
    });

    it('el mismo contacto dos veces en el mismo cliente es 409', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const email = emailUnico('repetido');
      await agregar(ficha.id, { email });
      esProblema(await agregar(ficha.id, { email }), 409, 'CONFLICTO');
    });

    it('el email de una cuenta que no es de contacto es 409', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const disenador = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      esProblema(
        await agregar(ficha.id, { email: disenador.email }),
        409,
        'CUENTA_EXISTENTE',
      );
    });

    it('solo se agregan a clientes Activos (CA-3.4)', async () => {
      for (const estado of ['POTENCIAL', 'INACTIVO'] as const) {
        const ficha = await crearCliente(ctx, { estado });
        esProblema(
          await agregar(ficha.id, { email: emailUnico() }),
          409,
          'CLIENTE_NO_ACTIVO',
        );
      }
    });

    it('a un cliente inexistente es 404', async () => {
      esProblema(
        await agregar(randomUUID(), { email: emailUnico() }),
        404,
        'NO_ENCONTRADO',
      );
    });
  });

  const revocar = (vinculoId: string) =>
    ctx
      .http()
      .delete(`/api/v1/contactos-adicionales/${vinculoId}`)
      .set(arq.auth);

  describe('cambio de permiso y revocación (CA-3.3)', () => {
    it('cambia el permiso y lo audita', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const alta = await agregar(ficha.id, { email: emailUnico() });
      const res = await ctx
        .http()
        .patch(`/api/v1/contactos-adicionales/${alta.body.id}`)
        .set(arq.auth)
        .send({ permiso: 'COMPLETO' });
      expect(res.status).toBe(200);
      expect(res.body.permiso).toBe('COMPLETO');
      const [registro] = await auditorias(
        'CONTACTO_ADICIONAL_PERMISO',
        alta.body.id,
      );
      expect(registro.detalle).toMatchObject({
        antes: 'SOLO_LECTURA',
        despues: 'COMPLETO',
      });
    });

    it('revocar quita el acceso, cierra las sesiones del contacto y lo audita', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const { vinculo, sesion } = await contactoActivo(ficha.id);

      const res = await revocar(vinculo.id);
      expect(res.status).toBe(204);
      // Revocación lógica (H21, Constitución IV): el vínculo queda como historial.
      expect(
        await ctx.prisma.contactoAdicional.findUnique({
          where: { id: vinculo.id },
        }),
      ).toMatchObject({
        estado: 'REVOCADO',
        revocadoEn: expect.any(Date),
        revocadoPorId: arq.usuarioId,
        permiso: 'SOLO_LECTURA',
      });
      esProblema(
        await ctx
          .http()
          .post('/api/v1/auth/refresh')
          .set('Cookie', sesion.cookieRefresh!),
        401,
        'NO_AUTENTICADO',
      );
      expect(
        await auditorias('CONTACTO_ADICIONAL_REVOCADO', vinculo.id),
      ).toHaveLength(1);
    });

    it('si no se pueden cerrar las sesiones, el acceso no se revoca', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const alta = await agregar(ficha.id, { email: emailUnico() });
      const espia = vi
        .spyOn(ctx.app.get(TokensService), 'revocarTodas')
        .mockRejectedValueOnce(new Error('falla la base de sesiones'));
      try {
        const res = await ctx
          .http()
          .delete(`/api/v1/contactos-adicionales/${alta.body.id}`)
          .set(arq.auth);
        expect(res.status).toBe(500);
      } finally {
        espia.mockRestore();
      }
      expect(
        await ctx.prisma.contactoAdicional.findUnique({
          where: { id: alta.body.id },
        }),
      ).toMatchObject({ estado: 'ACTIVO', revocadoEn: null });
      expect(
        await auditorias('CONTACTO_ADICIONAL_REVOCADO', alta.body.id),
      ).toHaveLength(0);
    });

    it('revocaciones simultáneas: una gana y la otra es 404', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const alta = await agregar(ficha.id, { email: emailUnico() });
      const borrar = () =>
        ctx
          .http()
          .delete(`/api/v1/contactos-adicionales/${alta.body.id}`)
          .set(arq.auth);
      const respuestas = await Promise.all([borrar(), borrar()]);
      expect(respuestas.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        204, 404,
      ]);
      expect(
        await auditorias('CONTACTO_ADICIONAL_REVOCADO', alta.body.id),
      ).toHaveLength(1);
    });
  });

  describe('después de revocar (H21)', () => {
    it('el contacto vuelve a entrar pero no ve la ficha ni la tiene entre las suyas', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const { vinculo, sesion } = await contactoActivo(ficha.id);
      expect((await revocar(vinculo.id)).status).toBe(204);

      const nueva = await iniciarSesion(ctx, sesion.email);
      esProblema(
        await ctx.http().get(`/api/v1/clientes/${ficha.id}`).set(nueva.auth),
        403,
        'SIN_PERMISO',
      );
      esProblema(
        await ctx.http().get('/api/v1/clientes/mios').set(nueva.auth),
        403,
        'SIN_PERMISO',
      );
      expect(
        await ctx.app
          .get(PermisosService)
          .permisoDeContactoPara(vinculo.usuarioId, ficha.id),
      ).toBeNull();
    });

    it('con otro cliente vigente: ve solo ese, y el permiso revocado no amplía el suyo', async () => {
      const a = (await crearClienteConCuenta(ctx)).ficha;
      const b = (await crearClienteConCuenta(ctx)).ficha;
      const email = emailUnico('dos-clientes');
      const enA = await agregar(a.id, { email, permiso: 'COMPLETO' });
      expect((await agregar(b.id, { email })).status).toBe(201);
      const { token } = ctx.dobles.notificador.ultimo(
        email,
        'INVITACION',
      ).datos;
      await ctx
        .http()
        .post('/api/v1/auth/activar')
        .send({ token, password: CLAVE })
        .expect(204);
      expect((await revocar(enA.body.id)).status).toBe(204);

      const sesion = await iniciarSesion(ctx, email);
      const mios = await ctx
        .http()
        .get('/api/v1/clientes/mios')
        .set(sesion.auth);
      expect(mios.status).toBe(200);
      expect(mios.body.items.map((c: { id: string }) => c.id)).toEqual([b.id]);
      esProblema(
        await ctx.http().get(`/api/v1/clientes/${a.id}`).set(sesion.auth),
        404,
        'NO_ENCONTRADO',
      );
      expect(
        await ctx.app
          .get(PermisosService)
          .permisoDeContacto(enA.body.usuarioId),
      ).toBe('SOLO_LECTURA');
    });

    it('la ficha no lista el vínculo revocado', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const queda = await agregar(ficha.id, { email: emailUnico() });
      const sale = await agregar(ficha.id, { email: emailUnico() });
      expect((await revocar(sale.body.id)).status).toBe(204);
      const res = await ctx
        .http()
        .get(`/api/v1/clientes/${ficha.id}`)
        .set(arq.auth);
      expect(res.status).toBe(200);
      expect(
        res.body.contactosAdicionales.map((c: { id: string }) => c.id),
      ).toEqual([queda.body.id]);
    });

    it('no se cambia el permiso de un vínculo revocado ni se revoca dos veces', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const alta = await agregar(ficha.id, { email: emailUnico() });
      expect((await revocar(alta.body.id)).status).toBe(204);
      esProblema(
        await ctx
          .http()
          .patch(`/api/v1/contactos-adicionales/${alta.body.id}`)
          .set(arq.auth)
          .send({ permiso: 'COMPLETO' }),
        404,
        'NO_ENCONTRADO',
      );
      esProblema(await revocar(alta.body.id), 404, 'NO_ENCONTRADO');
      expect(
        await ctx.prisma.contactoAdicional.findUniqueOrThrow({
          where: { id: alta.body.id },
        }),
      ).toMatchObject({ estado: 'REVOCADO', permiso: 'SOLO_LECTURA' });
    });

    it('volver a invitar al mismo contacto crea un vínculo nuevo y le devuelve el acceso', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const { vinculo, sesion } = await contactoActivo(ficha.id);
      expect((await revocar(vinculo.id)).status).toBe(204);

      const otra = await agregar(ficha.id, {
        email: sesion.email,
        permiso: 'COMPLETO',
      });
      expect(otra.status).toBe(201);
      expect(otra.body.id).not.toBe(vinculo.id);
      expect(otra.body).toMatchObject({
        usuarioId: vinculo.usuarioId,
        permiso: 'COMPLETO',
      });
      expect(
        await ctx.prisma.contactoAdicional.findMany({
          where: { usuarioId: vinculo.usuarioId, clienteId: ficha.id },
          orderBy: { createdAt: 'asc' },
          select: { id: true, estado: true },
        }),
      ).toEqual([
        { id: vinculo.id, estado: 'REVOCADO' },
        { id: otra.body.id, estado: 'ACTIVO' },
      ]);
      const nueva = await iniciarSesion(ctx, sesion.email);
      expect(
        (await ctx.http().get(`/api/v1/clientes/${ficha.id}`).set(nueva.auth))
          .status,
      ).toBe(200);
    });
  });

  describe('lo que ve el contacto en una ruta real (001/CA-8.1, N5)', () => {
    it('ve la ficha de su cliente como la ve el cliente, y no la de otros', async () => {
      const { usuario: cliente, ficha } = await crearClienteConCuenta(ctx);
      const otra = (await crearClienteConCuenta(ctx)).ficha;
      const { sesion } = await contactoActivo(ficha.id);

      const mios = await ctx
        .http()
        .get('/api/v1/clientes/mios')
        .set(sesion.auth);
      expect(mios.status).toBe(200);
      expect(mios.body.items.map((c: { id: string }) => c.id)).toEqual([
        ficha.id,
      ]);

      const delCliente = await ctx
        .http()
        .get('/api/v1/clientes/mios')
        .set((await iniciarSesion(ctx, cliente.email)).auth);
      expect(delCliente.body.items.map((c: { id: string }) => c.id)).toEqual([
        ficha.id,
      ]);

      expect(
        (await ctx.http().get(`/api/v1/clientes/${ficha.id}`).set(sesion.auth))
          .status,
      ).toBe(200);
      esProblema(
        await ctx.http().get(`/api/v1/clientes/${otra.id}`).set(sesion.auth),
        404,
        'NO_ENCONTRADO',
      );
    });

    it('con Solo lectura no edita la ficha', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const { sesion } = await contactoActivo(ficha.id);
      esProblema(
        await ctx
          .http()
          .patch(`/api/v1/clientes/${ficha.id}`)
          .set(sesion.auth)
          .send({ horarioContacto: 'Noches' }),
        403,
        'SIN_PERMISO',
      );
    });
  });
});
