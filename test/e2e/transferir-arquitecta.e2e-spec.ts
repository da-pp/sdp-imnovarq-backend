// T047 · CA-6.5: transferir el rol de Arquitecta en una sola operación.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { arquitecta, CLAVE, crearUsuario } from './apoyo/datos.js';
import { TokensService } from '../../src/modules/auth/tokens.service.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Transferir rol de Arquitecta (CA-6.5)', () => {
  let ctx: Contexto;
  let sis: Sesion;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    sis = await sesionComo(ctx, 'SISTEMA');
  });

  /** La base de pruebas comparte una sola Arquitecta: se la deja como estaba. */
  async function restaurar() {
    await ctx.prisma.usuario.updateMany({
      where: {
        perfil: 'ARQUITECTA',
        estado: 'ACTIVA',
        NOT: { email: 'arquitecta@pruebas.innovarq' },
      },
      data: { estado: 'BAJA' },
    });
    await arquitecta(ctx); // la reactiva
  }

  afterEach(restaurar);

  afterAll(async () => {
    await ctx.cerrar();
  });

  const transferir = (body: Record<string, unknown>, sesion: Sesion = sis) =>
    ctx
      .http()
      .post('/api/v1/usuarios/transferir-arquitecta')
      .set(sesion.auth)
      .send(body);

  it('la nueva pasa a Arquitecta y la anterior queda bloqueada, con auditoría y emails', async () => {
    const anterior = await arquitecta(ctx);
    const sesionAnterior = await iniciarSesion(ctx, anterior.email);
    const nueva = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const sesionNueva = await iniciarSesion(ctx, nueva.email);

    const res = await transferir({
      nuevaId: nueva.id,
      saliente: 'BLOQUEADA',
    }).expect(200);
    expect(res.body.anterior).toMatchObject({
      id: anterior.id,
      perfil: 'ARQUITECTA',
      estado: 'BLOQUEADA',
    });
    expect(res.body.nueva).toMatchObject({
      id: nueva.id,
      perfil: 'ARQUITECTA',
      estado: 'ACTIVA',
    });

    // Se cierran las sesiones de las dos.
    for (const s of [sesionAnterior, sesionNueva]) {
      esProblema(
        await ctx
          .http()
          .post('/api/v1/auth/refresh')
          .set('Cookie', s.cookieRefresh!),
        401,
        'NO_AUTENTICADO',
      );
    }

    const registro = await ctx.prisma.registroAuditoria.findFirst({
      where: { accion: 'ARQUITECTA_TRANSFERIDA', usuarioId: sis.usuarioId },
      orderBy: { fecha: 'desc' },
    });
    expect(registro?.detalle).toMatchObject({
      anterior: anterior.id,
      nueva: nueva.id,
      saliente: 'BLOQUEADA',
      estadoAnterior: 'ACTIVA',
      perfilAnteriorDeLaNueva: 'DISENADOR',
    });

    expect(
      ctx.dobles.notificador.de(anterior.email, 'ARQUITECTA_TRANSFERIDA'),
    ).toHaveLength(1);
    expect(
      ctx.dobles.notificador.de(nueva.email, 'ARQUITECTA_TRANSFERIDA'),
    ).toHaveLength(1);
  });

  it('la nueva Arquitecta debe configurar el 2FA al entrar', async () => {
    const nueva = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    await transferir({ nuevaId: nueva.id, saliente: 'BAJA' }).expect(200);

    const login = await ctx
      .http()
      .post('/api/v1/auth/login')
      .send({ email: nueva.email, password: CLAVE });
    esProblema(login, 401, 'DOSFA_REQUERIDO');
    expect(login.body.configurar).toBe(true);
  });

  it.each([
    ['un cliente', { perfil: 'CLIENTE' as const }],
    ['un contacto', { perfil: 'CONTACTO' as const }],
    [
      'una cuenta invitada',
      { perfil: 'DISENADOR' as const, estado: 'INVITADA' as const },
    ],
    [
      'una cuenta bloqueada',
      { perfil: 'DISENADOR' as const, estado: 'BLOQUEADA' as const },
    ],
  ])('no se transfiere a %s', async (_, datos) => {
    const destino = await crearUsuario(ctx, datos);
    esProblema(
      await transferir({ nuevaId: destino.id, saliente: 'BLOQUEADA' }),
      409,
      'TRANSICION_INVALIDA',
    );
    expect((await arquitecta(ctx)).estado).toBe('ACTIVA');
  });

  it('no se transfiere a la Arquitecta actual', async () => {
    const actual = await arquitecta(ctx);
    esProblema(
      await transferir({ nuevaId: actual.id, saliente: 'BLOQUEADA' }),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('un id inexistente da 404', async () => {
    esProblema(
      await transferir({
        nuevaId: '00000000-0000-7000-8000-000000000000',
        saliente: 'BAJA',
      }),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('solo Sis puede transferir', async () => {
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    const nueva = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    esProblema(
      await transferir({ nuevaId: nueva.id, saliente: 'BAJA' }, arq),
      403,
      'SIN_PERMISO',
    );
  });

  it('valida el estado saliente', async () => {
    const nueva = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    esProblema(
      await transferir({ nuevaId: nueva.id, saliente: 'ACTIVA' }),
      400,
      'VALIDACION',
    );
  });

  // T053: 2FA de la nueva (CA-6.5) y transferencias simultáneas.
  it('si la nueva ya tiene 2FA lo conserva: entra con su código, sin configurar', async () => {
    const nueva = await crearUsuario(ctx, {
      perfil: 'ADMINISTRACION',
      dosfaEmail: true,
    });
    await transferir({ nuevaId: nueva.id, saliente: 'BAJA' }).expect(200);

    const login = await ctx
      .http()
      .post('/api/v1/auth/login')
      .send({ email: nueva.email, password: CLAVE });
    esProblema(login, 401, 'DOSFA_REQUERIDO');
    expect(login.body.configurar).toBeFalsy();
    expect(login.body.metodo).toBe('EMAIL');
  });

  it('dos transferencias simultáneas: nunca un 500 y siempre una sola Arquitecta activa', async () => {
    // Si el servidor las intercala, la segunda falla con TRANSICION_INVALIDA
    // (actualización con condición de estado); si las atiende en serie, la
    // segunda transfiere desde la recién nombrada. En los dos casos, una sola activa.
    await arquitecta(ctx);
    const [a, b] = await Promise.all([
      crearUsuario(ctx, { perfil: 'DISENADOR' }),
      crearUsuario(ctx, { perfil: 'DISENADOR' }),
    ]);
    const respuestas = await Promise.all([
      transferir({ nuevaId: a.id, saliente: 'BLOQUEADA' }),
      transferir({ nuevaId: b.id, saliente: 'BLOQUEADA' }),
    ]);
    for (const r of respuestas) {
      expect([200, 409]).toContain(r.status);
      if (r.status === 409) expect(r.body.codigo).toBe('TRANSICION_INVALIDA');
    }
    expect(respuestas.some((r) => r.status === 200)).toBe(true);
    expect(
      await ctx.prisma.usuario.count({
        where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
      }),
    ).toBe(1);
  });

  // T059: si la Arquitecta saliente estaba siendo observada en modo soporte,
  // la transferencia cierra esa solicitud.
  it('cierra el modo soporte sobre la Arquitecta saliente', async () => {
    const actual = await arquitecta(ctx);
    const ahora = ctx.dobles.reloj.ahora();
    const sol = await ctx.prisma.solicitudSoporte.create({
      data: {
        solicitanteId: sis.usuarioId,
        usuarioId: actual.id,
        motivo: 'Revisar su firma',
        estado: 'ACEPTADA',
        inicio: ahora,
        fin: new Date(ahora.getTime() + 60 * 60_000),
      },
    });
    const nueva = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    await transferir({ nuevaId: nueva.id, saliente: 'BAJA' }).expect(200);

    const despues = await ctx.prisma.solicitudSoporte.findUniqueOrThrow({
      where: { id: sol.id },
    });
    expect(despues.estado).toBe('EXPIRADA');
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: { accion: 'SOPORTE_EXPIRADA', entidadId: sol.id },
      }),
    ).toBe(1);
  });

  // T060 · N18: el consentimiento se dio con otro perfil: la transferencia
  // cierra el modo soporte sobre la nueva Arquitecta.
  it('cierra el modo soporte sobre la nueva Arquitecta y su token deja de valer', async () => {
    await arquitecta(ctx);
    const nueva = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const ahora = ctx.dobles.reloj.ahora();
    const sol = await ctx.prisma.solicitudSoporte.create({
      data: {
        solicitanteId: sis.usuarioId,
        usuarioId: nueva.id,
        motivo: 'Revisar su tablero',
        estado: 'ACEPTADA',
        inicio: ahora,
        fin: new Date(ahora.getTime() + 60 * 60_000),
      },
    });
    const token = (
      await ctx
        .http()
        .post(`/api/v1/soporte/solicitudes/${sol.id}/token`)
        .set(sis.auth)
        .expect(200)
    ).body.token as string;
    const soporte = { Authorization: `Bearer ${token}` };
    await ctx.http().get('/api/v1/yo').set(soporte).expect(200);

    // T064: el cierre fija fin en el momento de la transferencia.
    ctx.dobles.reloj.avanzar(10 * 60_000);
    const transferencia = ctx.dobles.reloj.ahora();
    await transferir({ nuevaId: nueva.id, saliente: 'BLOQUEADA' }).expect(200);

    esProblema(
      await ctx.http().get('/api/v1/yo').set(soporte),
      401,
      'NO_AUTENTICADO',
    );
    const despues = await ctx.prisma.solicitudSoporte.findUniqueOrThrow({
      where: { id: sol.id },
    });
    expect(despues.estado).toBe('EXPIRADA');
    // El reloj de pruebas sigue corriendo: fin cae entre el inicio y el fin de la transferencia.
    expect(despues.fin!.getTime()).toBeGreaterThanOrEqual(
      transferencia.getTime(),
    );
    expect(despues.fin!.getTime()).toBeLessThanOrEqual(
      ctx.dobles.reloj.ahora().getTime(),
    );
    const registros = await ctx.prisma.registroAuditoria.findMany({
      where: { accion: 'SOPORTE_EXPIRADA', entidadId: sol.id },
    });
    expect(registros).toHaveLength(1);
    expect(registros[0]!.detalle).toMatchObject({ motivo: 'PERFIL_CAMBIADO' });
  });

  // T061: las solicitudes pendientes sobre la saliente quedan rechazadas.
  it('rechaza las solicitudes pendientes sobre la Arquitecta saliente', async () => {
    const actual = await arquitecta(ctx);
    const sol = await ctx.prisma.solicitudSoporte.create({
      data: {
        solicitanteId: sis.usuarioId,
        usuarioId: actual.id,
        motivo: 'Revisar su firma',
      },
    });
    const nueva = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    await transferir({ nuevaId: nueva.id, saliente: 'BLOQUEADA' }).expect(200);

    expect(
      (
        await ctx.prisma.solicitudSoporte.findUniqueOrThrow({
          where: { id: sol.id },
        })
      ).estado,
    ).toBe('RECHAZADA');
    expect(
      await ctx.prisma.registroAuditoria.count({
        where: { accion: 'SOPORTE_RECHAZADA', entidadId: sol.id },
      }),
    ).toBe(1);
  });

  // T067 · N25: aceptar durante la transferencia queda antes o después, nunca
  // aceptada con el perfil anterior sobre la cuenta ya Arquitecta.
  it('una aceptación simultánea con la transferencia queda cerrada o con el perfil nuevo', async () => {
    for (let i = 0; i < 20; i++) {
      await restaurar();
      const nueva = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      const sesionNueva = await iniciarSesion(ctx, nueva.email);
      const id = (
        await ctx
          .http()
          .post('/api/v1/soporte/solicitudes')
          .set(sis.auth)
          .send({ usuarioId: nueva.id, motivo: 'Revisar su tablero' })
          .expect(201)
      ).body.id as string;

      const [t, a] = await Promise.all([
        transferir({ nuevaId: nueva.id, saliente: 'BLOQUEADA' }),
        ctx
          .http()
          .post(`/api/v1/soporte/solicitudes/${id}/aceptar`)
          .set(sesionNueva.auth),
      ]);
      expect(t.status).toBe(200);
      const final = await ctx.prisma.solicitudSoporte.findUniqueOrThrow({
        where: { id },
      });
      if (a.status !== 200) {
        // T069: la sesión vieja ya no valía; la solicitud sigue pendiente,
        // sin aceptación auditada (el consentimiento se daría con el perfil nuevo).
        esProblema(a, 401, 'NO_AUTENTICADO');
        expect(final.estado).toBe('PENDIENTE');
        expect(
          await ctx.prisma.registroAuditoria.count({
            where: { accion: 'SOPORTE_ACEPTADA', entidadId: id },
          }),
        ).toBe(0);
        continue;
      }
      const aceptada = await ctx.prisma.registroAuditoria.findFirstOrThrow({
        where: { accion: 'SOPORTE_ACEPTADA', entidadId: id },
      });
      const perfil = (aceptada.detalle as { perfil?: string }).perfil;
      if (final.estado === 'ACEPTADA') {
        // Aceptó ya como Arquitecta: el consentimiento cubre el perfil nuevo.
        expect(perfil).toBe('ARQUITECTA');
      } else {
        // Aceptó como Diseñadora: la transferencia la cerró.
        expect(final.estado).toBe('EXPIRADA');
        expect(perfil).toBe('DISENADOR');
      }
    }
  });

  // T068 · N27: las sesiones se revocan en la misma transacción; si la
  // revocación falla, no queda una Arquitecta nueva con sesiones vivas.
  it('si no se pueden revocar las sesiones, la transferencia se deshace entera', async () => {
    const actual = await arquitecta(ctx);
    const nueva = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const sesion = await iniciarSesion(ctx, nueva.email);
    const espia = vi
      .spyOn(ctx.app.get(TokensService), 'revocarTodas')
      .mockRejectedValueOnce(new Error('falla la base de sesiones'));
    try {
      const res = await transferir({
        nuevaId: nueva.id,
        saliente: 'BLOQUEADA',
      });
      expect(res.status).toBe(500);
    } finally {
      espia.mockRestore();
    }
    const [a, n] = await Promise.all([
      ctx.prisma.usuario.findUniqueOrThrow({ where: { id: actual.id } }),
      ctx.prisma.usuario.findUniqueOrThrow({ where: { id: nueva.id } }),
    ]);
    expect(a).toMatchObject({ perfil: 'ARQUITECTA', estado: 'ACTIVA' });
    expect(n).toMatchObject({ perfil: 'DISENADOR', estado: 'ACTIVA' });
    const yo = await ctx.http().get('/api/v1/yo').set(sesion.auth).expect(200);
    expect(yo.body.perfil).toBe('DISENADOR');
  });

  // T070 · N28: una sesión no nace con un perfil que ya no es el de la cuenta.
  // El doble hace la transferencia entre la lectura del usuario y la emisión,
  // que es la ventana de la carrera, sin depender del timing.
  describe('sesiones emitidas durante la transferencia (T070)', () => {
    function transferirAntesDeEmitir(nuevaId: string) {
      const tokens = ctx.app.get(TokensService);
      const original = tokens.emitir.bind(tokens);
      return vi
        .spyOn(tokens, 'emitir')
        .mockImplementationOnce(async (...args) => {
          await transferir({ nuevaId, saliente: 'BLOQUEADA' }).expect(200);
          return original(...args);
        });
    }
    const sesionesVivas = (usuarioId: string) =>
      ctx.prisma.sesion.count({ where: { usuarioId, revocadaAt: null } });

    it('un login leído antes de la transferencia no emite una sesión de Arquitecta sin 2FA', async () => {
      await arquitecta(ctx);
      const nueva = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      const espia = transferirAntesDeEmitir(nueva.id);
      try {
        const res = await ctx
          .http()
          .post('/api/v1/auth/login')
          .send({ email: nueva.email, password: CLAVE });
        esProblema(res, 401, 'NO_AUTENTICADO');
      } finally {
        espia.mockRestore();
      }
      expect(await sesionesVivas(nueva.id)).toBe(0);
    });

    it('un refresh leído antes de la transferencia tampoco', async () => {
      await arquitecta(ctx);
      const nueva = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      const vieja = await iniciarSesion(ctx, nueva.email);
      const espia = transferirAntesDeEmitir(nueva.id);
      try {
        const res = await ctx
          .http()
          .post('/api/v1/auth/refresh')
          .set('Cookie', vieja.cookieRefresh!);
        esProblema(res, 401, 'NO_AUTENTICADO');
      } finally {
        espia.mockRestore();
      }
      expect(await sesionesVivas(nueva.id)).toBe(0);
    });
  });
});
