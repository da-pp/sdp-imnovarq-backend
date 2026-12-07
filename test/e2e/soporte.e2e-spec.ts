// T020 · RF-11: modo soporte con consentimiento.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

const MINUTO = 60_000;

describe('Modo soporte (RF-11)', () => {
  let ctx: Contexto;
  let sis: Sesion;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    sis = await sesionComo(ctx, 'SISTEMA');
  });

  afterAll(async () => {
    await ctx.cerrar();
  });

  async function solicitud(motivo = 'No ve su obra en el inicio') {
    const u = await crearUsuario(ctx, { perfil: 'CLIENTE' });
    const usuario = await iniciarSesion(ctx, u.email);
    const res = await ctx
      .http()
      .post('/api/v1/soporte/solicitudes')
      .set(sis.auth)
      .send({ usuarioId: u.id, motivo });
    return { u, usuario, res, id: res.body.id as string };
  }

  const responder = (id: string, s: Sesion, decision: 'aceptar' | 'rechazar') =>
    ctx
      .http()
      .post(`/api/v1/soporte/solicitudes/${id}/${decision}`)
      .set(s.auth);
  const pedirToken = (id: string) =>
    ctx.http().post(`/api/v1/soporte/solicitudes/${id}/token`).set(sis.auth);

  async function accesoAceptado() {
    const datos = await solicitud();
    await responder(datos.id, datos.usuario, 'aceptar').expect(200);
    const token = (await pedirToken(datos.id).expect(200)).body.token as string;
    return { ...datos, soporte: { Authorization: `Bearer ${token}` } };
  }

  describe('consentimiento (CA-11.1)', () => {
    it('Sis pide acceso con motivo y el usuario recibe la solicitud', async () => {
      const { u, res } = await solicitud('Reporta un error en su perfil');

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        usuarioId: u.id,
        motivo: 'Reporta un error en su perfil',
        estado: 'PENDIENTE',
      });
      expect(
        ctx.dobles.notificador.ultimo(u.email, 'SOLICITUD_SOPORTE').datos,
      ).toMatchObject({
        solicitudId: res.body.id,
        motivo: 'Reporta un error en su perfil',
      });
    });

    it('el motivo es obligatorio', async () => {
      const u = await crearUsuario(ctx, { perfil: 'CLIENTE' });
      esProblema(
        await ctx
          .http()
          .post('/api/v1/soporte/solicitudes')
          .set(sis.auth)
          .send({ usuarioId: u.id }),
        400,
        'VALIDACION',
      );
    });

    it('sin aceptación no hay acceso', async () => {
      const { id } = await solicitud();
      esProblema(await pedirToken(id), 409, 'TRANSICION_INVALIDA');
    });

    it('si el usuario rechaza no hay acceso', async () => {
      const { id, usuario } = await solicitud();
      const res = await responder(id, usuario, 'rechazar').expect(200);
      expect(res.body.estado).toBe('RECHAZADA');
      esProblema(await pedirToken(id), 409, 'TRANSICION_INVALIDA');
    });

    it('solo el usuario destinatario responde la solicitud', async () => {
      const { id } = await solicitud();
      const otro = await sesionComo(ctx, 'CLIENTE');
      esProblema(await responder(id, otro, 'aceptar'), 403, 'SIN_PERMISO');
    });

    it('solo Sis pide acceso', async () => {
      const arq = await sesionComo(ctx, 'ARQUITECTA');
      const u = await crearUsuario(ctx, { perfil: 'CLIENTE' });
      const res = await ctx
        .http()
        .post('/api/v1/soporte/solicitudes')
        .set(arq.auth)
        .send({ usuarioId: u.id, motivo: 'x' });
      esProblema(res, 403, 'SIN_PERMISO');
    });
  });

  describe('acceso de solo lectura por 60 minutos (CA-11.2)', () => {
    it('con el token ve lo que el usuario ve', async () => {
      const { u, soporte } = await accesoAceptado();
      const res = await ctx.http().get('/api/v1/yo').set(soporte).expect(200);
      expect(res.body).toMatchObject({ id: u.id, email: u.email });
    });

    it('no puede modificar nada', async () => {
      const { u, soporte } = await accesoAceptado();
      esProblema(
        await ctx
          .http()
          .patch('/api/v1/yo')
          .set(soporte)
          .send({ telefono: '+54911' }),
        403,
        'SOPORTE_SOLO_LECTURA',
      );
      expect(
        (await ctx.prisma.usuario.findUniqueOrThrow({ where: { id: u.id } }))
          .telefono,
      ).toBeNull();
    });

    it('vence a los 60 minutos de la aceptación y no se renueva sin nuevo consentimiento', async () => {
      const { id, soporte } = await accesoAceptado();

      ctx.dobles.reloj.avanzar(61 * MINUTO);

      esProblema(
        await ctx.http().get('/api/v1/yo').set(soporte),
        401,
        'NO_AUTENTICADO',
      );
      esProblema(await pedirToken(id), 409, 'TRANSICION_INVALIDA');
      const solicitudGuardada =
        await ctx.prisma.solicitudSoporte.findUniqueOrThrow({ where: { id } });
      expect(solicitudGuardada.estado).toBe('EXPIRADA');
    });
  });

  describe('consulta de solicitudes', () => {
    it('Sis lista las solicitudes, de la más nueva a la más vieja, con el usuario', async () => {
      const { u, id } = await solicitud('Motivo para listar');
      const res = await ctx
        .http()
        .get('/api/v1/soporte/solicitudes')
        .set(sis.auth)
        .expect(200);

      expect(res.body.items[0]).toMatchObject({
        id,
        motivo: 'Motivo para listar',
        estado: 'PENDIENTE',
        // CA-1.5 (T048): para Sis, el email del cliente viene enmascarado.
        usuario: { id: u.id, email: `${u.email[0]}***@prueba.com` },
      });
    });

    it('el usuario ve solo sus solicitudes, con el motivo', async () => {
      const { id, usuario } = await solicitud('Motivo propio');
      await solicitud('De otro usuario');

      const res = await ctx
        .http()
        .get('/api/v1/soporte/solicitudes')
        .set(usuario.auth)
        .expect(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({ id, motivo: 'Motivo propio' });

      const una = await ctx
        .http()
        .get(`/api/v1/soporte/solicitudes/${id}`)
        .set(usuario.auth)
        .expect(200);
      expect(una.body).toMatchObject({ id, estado: 'PENDIENTE' });
    });

    it('otro usuario no ve una solicitud ajena', async () => {
      const { id } = await solicitud();
      const otro = await sesionComo(ctx, 'CLIENTE');
      esProblema(
        await ctx
          .http()
          .get(`/api/v1/soporte/solicitudes/${id}`)
          .set(otro.auth),
        404,
        'NO_ENCONTRADO',
      );
    });

    it('una solicitud aceptada y vencida figura como expirada', async () => {
      const { id } = await accesoAceptado();
      ctx.dobles.reloj.avanzar(61 * MINUTO);
      const res = await ctx
        .http()
        .get(`/api/v1/soporte/solicitudes/${id}`)
        .set(sis.auth)
        .expect(200);
      expect(res.body.estado).toBe('EXPIRADA');
    });
  });

  describe('auditoría (CA-11.3)', () => {
    it('registra cada request con quién, cuándo, qué pantalla y motivo', async () => {
      const { id, soporte } = await accesoAceptado();
      await ctx.http().get('/api/v1/yo').set(soporte).expect(200);
      await ctx.http().get('/api/v1/yo/notificaciones').set(soporte);

      const registros = await ctx.prisma.registroAuditoria.findMany({
        where: {
          accion: 'SOPORTE_ACCESO',
          usuarioId: sis.usuarioId,
          entidadId: id,
        },
        orderBy: { fecha: 'asc' },
      });
      expect(
        registros.map((r) => (r.detalle as { ruta: string }).ruta),
      ).toEqual(['GET /api/v1/yo', 'GET /api/v1/yo/notificaciones']);
      expect(registros[0].detalle).toMatchObject({
        motivo: 'No ve su obra en el inicio',
      });
    });
  });

  // T057: la expiración anticipada fija `fin` y queda en la auditoría.
  async function expiradaAntes(id: string, motivo: string) {
    const s = await ctx.prisma.solicitudSoporte.findUniqueOrThrow({
      where: { id },
    });
    expect(s.estado).toBe('EXPIRADA');
    expect(s.fin!.getTime()).toBeLessThanOrEqual(
      ctx.dobles.reloj.ahora().getTime(),
    );
    const registros = await ctx.prisma.registroAuditoria.findMany({
      where: { accion: 'SOPORTE_EXPIRADA', entidadId: id },
    });
    expect(registros).toHaveLength(1);
    expect(registros[0]!.detalle).toMatchObject({ motivo });
  }

  // T051 · R7: el token es solo de quien pidió el acceso y exige cuentas activas.
  describe('alcance del token de soporte (T051)', () => {
    it('otro Sis no obtiene el token de una solicitud ajena', async () => {
      const datos = await solicitud();
      await responder(datos.id, datos.usuario, 'aceptar').expect(200);
      const otroSis = await sesionComo(ctx, 'SISTEMA');
      esProblema(
        await ctx
          .http()
          .post(`/api/v1/soporte/solicitudes/${datos.id}/token`)
          .set(otroSis.auth),
        404,
        'NO_ENCONTRADO',
      );
    });

    it('si el usuario observado deja de estar activo, el token deja de valer', async () => {
      const { u, id, soporte } = await accesoAceptado();
      await ctx.http().get('/api/v1/yo').set(soporte).expect(200);
      await ctx.prisma.usuario.update({
        where: { id: u.id },
        data: { estado: 'BLOQUEADA' },
      });
      esProblema(
        await ctx.http().get('/api/v1/yo').set(soporte),
        401,
        'NO_AUTENTICADO',
      );
      await expiradaAntes(id, 'USUARIO_INACTIVO');
    });

    it('si el Sis que pidió el acceso deja de estar activo, el token deja de valer', async () => {
      const propio = await sesionComo(ctx, 'SISTEMA');
      const u = await crearUsuario(ctx, { perfil: 'CLIENTE' });
      const usuario = await iniciarSesion(ctx, u.email);
      const creada = await ctx
        .http()
        .post('/api/v1/soporte/solicitudes')
        .set(propio.auth)
        .send({ usuarioId: u.id, motivo: 'Revisar su perfil' })
        .expect(201);
      await responder(creada.body.id, usuario, 'aceptar').expect(200);
      const token = (
        await ctx
          .http()
          .post(`/api/v1/soporte/solicitudes/${creada.body.id}/token`)
          .set(propio.auth)
          .expect(200)
      ).body.token as string;
      const soporte = { Authorization: `Bearer ${token}` };
      await ctx.http().get('/api/v1/yo').set(soporte).expect(200);

      await ctx.prisma.usuario.update({
        where: { id: propio.usuarioId },
        data: { estado: 'BAJA' },
      });
      esProblema(
        await ctx.http().get('/api/v1/yo').set(soporte),
        401,
        'NO_AUTENTICADO',
      );
      await expiradaAntes(creada.body.id as string, 'SIS_INACTIVO');
    });
  });

  // T059 · N13: la solicitud se cierra en la misma operación que bloquea o da
  // de baja, sin esperar a que el Sis vuelva a usar el token.
  describe('cierre del modo soporte al cambiar el estado de una cuenta (T059)', () => {
    const accion = (s: Sesion, id: string, que: 'bloquear' | 'baja') =>
      ctx.http().post(`/api/v1/usuarios/${id}/${que}`).set(s.auth);

    it('bloquear al usuario observado cierra la solicitud en el acto, una sola vez', async () => {
      const { u, id, soporte } = await accesoAceptado();
      await accion(sis, u.id, 'bloquear').expect(200);

      await expiradaAntes(id, 'USUARIO_INACTIVO');
      const registro = await ctx.prisma.registroAuditoria.findFirstOrThrow({
        where: { accion: 'SOPORTE_EXPIRADA', entidadId: id },
      });
      expect(registro.usuarioId).toBe(sis.usuarioId);
      expect(registro.detalle).toMatchObject({
        usuarioObservado: u.id,
        solicitante: sis.usuarioId,
      });

      // El token ya no vale y no se vuelve a auditar el cierre.
      for (let i = 0; i < 2; i++)
        esProblema(
          await ctx.http().get('/api/v1/yo').set(soporte),
          401,
          'NO_AUTENTICADO',
        );
      await expiradaAntes(id, 'USUARIO_INACTIVO');
    });

    it('dar de baja al Sis solicitante cierra sus solicitudes aceptadas', async () => {
      const propio = await sesionComo(ctx, 'SISTEMA');
      const u = await crearUsuario(ctx, { perfil: 'CLIENTE' });
      const usuario = await iniciarSesion(ctx, u.email);
      const creada = await ctx
        .http()
        .post('/api/v1/soporte/solicitudes')
        .set(propio.auth)
        .send({ usuarioId: u.id, motivo: 'Revisar su perfil' })
        .expect(201);
      await responder(creada.body.id, usuario, 'aceptar').expect(200);

      await accion(sis, propio.usuarioId, 'baja').expect(200);
      await expiradaAntes(creada.body.id as string, 'SIS_INACTIVO');
    });

    it('las solicitudes de otras cuentas no cambian', async () => {
      const pendiente = await solicitud();
      const otra = await accesoAceptado();
      const tercero = await crearUsuario(ctx, { perfil: 'CLIENTE' });
      await accion(sis, tercero.id, 'bloquear').expect(200);

      const [p, o] = await Promise.all(
        [pendiente.id, otra.id].map((id) =>
          ctx.prisma.solicitudSoporte.findUniqueOrThrow({ where: { id } }),
        ),
      );
      expect(p.estado).toBe('PENDIENTE');
      expect(o.estado).toBe('ACEPTADA');
    });

    // T061 · N19: una pendiente no puede aceptarse después de un desbloqueo.
    const rechazadaSola = async (id: string, motivo: string) => {
      const s = await ctx.prisma.solicitudSoporte.findUniqueOrThrow({
        where: { id },
      });
      expect(s.estado).toBe('RECHAZADA');
      const registros = await ctx.prisma.registroAuditoria.findMany({
        where: { accion: 'SOPORTE_RECHAZADA', entidadId: id },
      });
      expect(registros).toHaveLength(1);
      expect(registros[0]!.usuarioId).toBe(sis.usuarioId);
      expect(registros[0]!.detalle).toMatchObject({ motivo, automatica: true });
    };

    it('bloquear al usuario observado rechaza sus solicitudes pendientes', async () => {
      const { u, id } = await solicitud();
      await accion(sis, u.id, 'bloquear').expect(200);
      await rechazadaSola(id, 'USUARIO_INACTIVO');

      // Desbloqueado, ya no puede aceptar la solicitud vieja.
      await ctx
        .http()
        .post(`/api/v1/usuarios/${u.id}/desbloquear`)
        .set(sis.auth)
        .expect(200);
      const otraSesion = await iniciarSesion(ctx, u.email);
      esProblema(
        await responder(id, otraSesion, 'aceptar'),
        409,
        'TRANSICION_INVALIDA',
      );
    });

    it('dar de baja al Sis solicitante rechaza sus solicitudes pendientes', async () => {
      const propio = await sesionComo(ctx, 'SISTEMA');
      const u = await crearUsuario(ctx, { perfil: 'CLIENTE' });
      const creada = await ctx
        .http()
        .post('/api/v1/soporte/solicitudes')
        .set(propio.auth)
        .send({ usuarioId: u.id, motivo: 'Revisar su perfil' })
        .expect(201);
      await accion(sis, propio.usuarioId, 'baja').expect(200);
      await rechazadaSola(creada.body.id as string, 'SIS_INACTIVO');
    });
  });

  // T060 · N17 y N15: correcciones de la expiración anticipada.
  describe('expiración anticipada: casos borde (T060)', () => {
    it('una solicitud que ya venció no cambia su fin ni se audita al bloquear', async () => {
      const { u, id } = await accesoAceptado();
      const antes = await ctx.prisma.solicitudSoporte.findUniqueOrThrow({
        where: { id },
      });
      ctx.dobles.reloj.avanzar(3 * 24 * 60 * MINUTO);
      await ctx
        .http()
        .post(`/api/v1/usuarios/${u.id}/bloquear`)
        .set(sis.auth)
        .expect(200);

      const despues = await ctx.prisma.solicitudSoporte.findUniqueOrThrow({
        where: { id },
      });
      expect(despues.estado).toBe('EXPIRADA');
      expect(despues.fin).toEqual(antes.fin);
      expect(
        await ctx.prisma.registroAuditoria.count({
          where: { accion: 'SOPORTE_EXPIRADA', entidadId: id },
        }),
      ).toBe(0);
    });

    it('requests en paralelo por la red de seguridad: un solo SOPORTE_EXPIRADA', async () => {
      const { u, id, soporte } = await accesoAceptado();
      await ctx.prisma.usuario.update({
        where: { id: u.id },
        data: { estado: 'BLOQUEADA' },
      });
      const respuestas = await Promise.all(
        [0, 1, 2].map(() => ctx.http().get('/api/v1/yo').set(soporte)),
      );
      for (const r of respuestas) esProblema(r, 401, 'NO_AUTENTICADO');
      await expiradaAntes(id, 'USUARIO_INACTIVO');
    });
  });

  // T063 · N21: responder y pedir son atómicos frente a otras operaciones.
  describe('respuestas y pedidos simultáneos (T063)', () => {
    const bloquear = (id: string) =>
      ctx.http().post(`/api/v1/usuarios/${id}/bloquear`).set(sis.auth);

    it('aceptar y rechazar a la vez: uno responde 200 y el otro 409', async () => {
      for (let i = 0; i < 5; i++) {
        const { id, usuario } = await solicitud();
        const res = await Promise.all([
          responder(id, usuario, 'aceptar'),
          responder(id, usuario, 'rechazar'),
        ]);
        expect(res.map((r) => r.status).sort((a, b) => a - b)).toEqual([
          200, 409,
        ]);
        const final = await ctx.prisma.solicitudSoporte.findUniqueOrThrow({
          where: { id },
        });
        expect(final.estado).toBe(
          res.find((r) => r.status === 200)!.body.estado,
        );
      }
    });

    it('aceptar mientras bloquean al usuario nunca deja una solicitud aceptada', async () => {
      for (let i = 0; i < 5; i++) {
        const { id, u, usuario } = await solicitud();
        await Promise.all([responder(id, usuario, 'aceptar'), bloquear(u.id)]);
        const final = await ctx.prisma.solicitudSoporte.findUniqueOrThrow({
          where: { id },
        });
        expect(['RECHAZADA', 'EXPIRADA']).toContain(final.estado);
      }
    });

    it('pedir acceso mientras bloquean al usuario nunca deja una pendiente', async () => {
      for (let i = 0; i < 5; i++) {
        const u = await crearUsuario(ctx, { perfil: 'CLIENTE' });
        await Promise.all([
          ctx
            .http()
            .post('/api/v1/soporte/solicitudes')
            .set(sis.auth)
            .send({ usuarioId: u.id, motivo: 'Revisar su obra' }),
          bloquear(u.id),
        ]);
        expect(
          await ctx.prisma.solicitudSoporte.count({
            where: { usuarioId: u.id, estado: 'PENDIENTE' },
          }),
        ).toBe(0);
      }
    });
  });

  // T064 · N22: todo el ciclo de la solicitud queda en la auditoría.
  describe('auditoría del ciclo de la solicitud (T064)', () => {
    const registrosDe = (id: string) =>
      ctx.prisma.registroAuditoria.findMany({
        where: { entidad: 'solicitud_soporte', entidadId: id },
        orderBy: { fecha: 'asc' },
      });

    it('pedir acceso audita SOPORTE_SOLICITADA a nombre del Sis, con IP y User-Agent', async () => {
      const u = await crearUsuario(ctx, { perfil: 'CLIENTE' });
      const res = await ctx
        .http()
        .post('/api/v1/soporte/solicitudes')
        .set(sis.auth)
        .set('User-Agent', 'auditoria-t064')
        .send({ usuarioId: u.id, motivo: 'Revisar su obra' })
        .expect(201);
      const registros = await registrosDe(res.body.id as string);
      expect(registros).toHaveLength(1);
      expect(registros[0]).toMatchObject({
        accion: 'SOPORTE_SOLICITADA',
        usuarioId: sis.usuarioId,
        userAgent: 'auditoria-t064',
        detalle: {
          usuarioObservado: u.id,
          solicitante: sis.usuarioId,
          motivo: 'Revisar su obra',
        },
      });
    });

    it('aceptar audita SOPORTE_ACEPTADA a nombre del usuario, con el fin del acceso', async () => {
      const { id, u, usuario } = await solicitud();
      const res = await responder(id, usuario, 'aceptar').expect(200);
      const registros = await registrosDe(id);
      expect(registros.map((r) => r.accion)).toEqual([
        'SOPORTE_SOLICITADA',
        'SOPORTE_ACEPTADA',
      ]);
      expect(registros[1]).toMatchObject({
        usuarioId: u.id,
        detalle: {
          usuarioObservado: u.id,
          solicitante: sis.usuarioId,
          fin: res.body.fin,
        },
      });
    });

    it('rechazar audita SOPORTE_RECHAZADA manual (automatica: false)', async () => {
      const { id, u, usuario } = await solicitud();
      await responder(id, usuario, 'rechazar').expect(200);
      const registros = await registrosDe(id);
      expect(registros.map((r) => r.accion)).toEqual([
        'SOPORTE_SOLICITADA',
        'SOPORTE_RECHAZADA',
      ]);
      expect(registros[1]).toMatchObject({
        usuarioId: u.id,
        detalle: {
          usuarioObservado: u.id,
          solicitante: sis.usuarioId,
          automatica: false,
        },
      });
    });

    it('una respuesta rechazada con 409 no deja registro', async () => {
      const { id, usuario } = await solicitud();
      await Promise.all([
        responder(id, usuario, 'aceptar'),
        responder(id, usuario, 'rechazar'),
      ]);
      const respuestas = (await registrosDe(id)).filter(
        (r) => r.accion !== 'SOPORTE_SOLICITADA',
      );
      expect(respuestas).toHaveLength(1);
    });
  });

  // T067 · N24: pedir acceso se serializa con el bloqueo del Sis solicitante.
  describe('carreras residuales del modo soporte (T067)', () => {
    it('un Sis que pide acceso mientras lo bloquean no deja una pendiente viva', async () => {
      for (let i = 0; i < 10; i++) {
        const otro = await crearUsuario(ctx, { perfil: 'SISTEMA' });
        const sesionOtro = await iniciarSesion(ctx, otro.email);
        const u = await crearUsuario(ctx, { perfil: 'CLIENTE' });
        const [pedido] = await Promise.all([
          ctx
            .http()
            .post('/api/v1/soporte/solicitudes')
            .set(sesionOtro.auth)
            .send({ usuarioId: u.id, motivo: 'Revisar su obra' }),
          ctx
            .http()
            .post(`/api/v1/usuarios/${otro.id}/bloquear`)
            .set(sis.auth)
            .expect(200),
        ]);
        expect([201, 401]).toContain(pedido.status);
        expect(
          await ctx.prisma.solicitudSoporte.count({
            where: { solicitanteId: otro.id, estado: 'PENDIENTE' },
          }),
        ).toBe(0);
      }
    });
  });
});
