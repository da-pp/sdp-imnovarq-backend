// T011 · RF-4 (CA-4.6 a CA-4.9): Google Calendar con un doble del puerto.
// La publicación es asíncrona (outbox): los efectos en Google se esperan.
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { arquitecta, crearCliente, crearUsuario } from './apoyo/datos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

const HORA = 3_600_000;
const DIA = 24 * HORA;
const horario = () =>
  new Date(
    Date.UTC(2032, 0, 1, 13) +
      Math.floor(Math.random() * 3_000) * DIA +
      Math.floor(Math.random() * 6) * HORA,
  );

describe('Google Calendar (CA-4.6 a CA-4.9)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  const codigo = `codigo-${Date.now()}`;
  const refresh = `refresh-${codigo}`; // lo que devuelve el doble al conectar

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
  });

  /** La Arquitecta es compartida: cada test la deja desconectada y con Google arriba. */
  afterEach(async () => {
    ctx.dobles.calendario.levantar();
    await ctx.prisma.conexionGoogle.deleteMany({});
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  const conectar = (s: Sesion = arq) =>
    ctx
      .http()
      .post('/api/v1/integraciones/google-calendar/conectar')
      .set(s.auth)
      .send({ codigo });
  const agendar = async (inicio = horario()) =>
    ctx
      .http()
      .post('/api/v1/citas')
      .set(arq.auth)
      .send({
        clienteId: (await crearCliente(ctx)).id,
        inicio: inicio.toISOString(),
        duracionMin: 60,
        lugar: 'Estudio',
        motivo: 'PRIMERA_REUNION',
      });
  const accion = (id: string, que: string, datos: object = {}) =>
    ctx.http().post(`/api/v1/citas/${id}/${que}`).set(arq.auth).send(datos);
  const eventoDe = (citaId: string) =>
    esperarA(async () => {
      const cita = await ctx.prisma.cita.findUniqueOrThrow({
        where: { id: citaId },
      });
      return cita.googleEventId
        ? ctx.dobles.calendario.eventos.get(cita.googleEventId)
        : undefined;
    });

  describe('conexión (CA-4.6)', () => {
    it('conecta desde Mi perfil, guarda el token cifrado y lo audita', async () => {
      const res = await conectar();
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ conectada: true, estado: 'CONECTADA' });

      const conexion = await ctx.prisma.conexionGoogle.findUniqueOrThrow({
        where: { usuarioId: arq.usuarioId },
      });
      expect(conexion.refreshToken).not.toContain(refresh);
      expect(
        await ctx.prisma.registroAuditoria.count({
          where: {
            accion: 'GOOGLE_CALENDAR_CONECTADO',
            usuarioId: arq.usuarioId,
          },
        }),
      ).toBeGreaterThan(0);

      const estado = await ctx
        .http()
        .get('/api/v1/integraciones/google-calendar')
        .set(arq.auth);
      expect(estado.body).toEqual({ conectada: true, estado: 'CONECTADA' });
    });

    it('desconectar borra la conexión, lo audita y deja de publicar', async () => {
      await conectar();
      const res = await ctx
        .http()
        .delete('/api/v1/integraciones/google-calendar')
        .set(arq.auth);
      expect(res.status).toBe(204);
      expect(
        await ctx.prisma.conexionGoogle.findUnique({
          where: { usuarioId: arq.usuarioId },
        }),
      ).toBeNull();
      expect(
        await ctx.prisma.registroAuditoria.count({
          where: {
            accion: 'GOOGLE_CALENDAR_DESCONECTADO',
            usuarioId: arq.usuarioId,
          },
        }),
      ).toBeGreaterThan(0);

      const cita = await agendar();
      await new Promise((ok) => setTimeout(ok, 500));
      expect(
        (
          await ctx.prisma.cita.findUniqueOrThrow({
            where: { id: cita.body.id },
          })
        ).googleEventId,
      ).toBeNull();
    });

    it('desconectar revoca el token en Google (T032)', async () => {
      await conectar();
      ctx.dobles.calendario.revocados = [];
      const res = await ctx
        .http()
        .delete('/api/v1/integraciones/google-calendar')
        .set(arq.auth);
      expect(res.status).toBe(204);
      expect(ctx.dobles.calendario.revocados).toEqual([refresh]);
    });

    it('si Google no revoca, se desconecta igual (T032)', async () => {
      await conectar();
      ctx.dobles.calendario.revocados = [];
      ctx.dobles.calendario.caer();
      const res = await ctx
        .http()
        .delete('/api/v1/integraciones/google-calendar')
        .set(arq.auth);
      expect(res.status).toBe(204);
      expect(ctx.dobles.calendario.revocados).toEqual([]);
      expect(
        await ctx.prisma.conexionGoogle.findUnique({
          where: { usuarioId: arq.usuarioId },
        }),
      ).toBeNull();
    });

    it('sin conexión el estado lo dice', async () => {
      const res = await ctx
        .http()
        .get('/api/v1/integraciones/google-calendar')
        .set(arq.auth);
      expect(res.body).toEqual({ conectada: false, estado: null });
    });

    it('solo la Arquitecta conecta su calendario', async () => {
      esProblema(
        await conectar(await sesionComo(ctx, 'CLIENTE')),
        403,
        'SIN_PERMISO',
      );
    });
  });

  describe('publicación de citas (CA-4.6)', () => {
    it('crear, reprogramar y cancelar se reflejan en el mismo evento', async () => {
      await conectar();
      const inicio = horario();
      const cita = await agendar(inicio);
      const evento = await eventoDe(cita.body.id);
      expect(evento).toMatchObject({
        refreshToken: refresh,
        inicio,
        fin: new Date(inicio.getTime() + HORA),
        cancelado: false,
      });

      // Reprogramar mueve el evento y lo pasa a la cita nueva.
      const nuevoInicio = horario();
      const nueva = await accion(cita.body.id, 'reprogramar', {
        inicio: nuevoInicio.toISOString(),
      });
      const movido = await esperarA(async () => {
        const e = await eventoDe(nueva.body.id);
        return e.inicio.getTime() === nuevoInicio.getTime() ? e : undefined;
      });
      expect(movido.id).toBe(evento.id);

      await accion(nueva.body.id, 'cancelar', { motivo: 'Viaje' });
      await esperarA(async () => (await eventoDe(nueva.body.id)).cancelado);
    });
  });

  describe('ocupados (CA-4.7)', () => {
    it('se ven en la agenda sin detalle y cuentan para la superposición', async () => {
      await conectar();
      const inicio = horario();
      ctx.dobles.calendario.ocupado(
        refresh,
        inicio,
        new Date(inicio.getTime() + 2 * HORA),
      );

      const agenda = await ctx
        .http()
        .get('/api/v1/agenda')
        .query({
          desde: new Date(inicio.getTime() - HORA).toISOString(),
          hasta: new Date(inicio.getTime() + 3 * HORA).toISOString(),
        })
        .set(arq.auth);
      expect(agenda.body.ocupados).toEqual([
        {
          inicio: inicio.toISOString(),
          fin: new Date(inicio.getTime() + 2 * HORA).toISOString(),
        },
      ]);

      const cita = await agendar(new Date(inicio.getTime() + HORA));
      expect(cita.body.superposiciones).toEqual([
        expect.objectContaining({ tipo: 'OCUPADO' }),
      ]);
    });
  });

  describe('fallas (CA-4.8)', () => {
    it('con Google caído la agenda sigue, la conexión queda con error y se avisa', async () => {
      await conectar();
      ctx.dobles.calendario.caer();

      const cita = await agendar();
      expect(cita.status).toBe(201);
      const agenda = await ctx
        .http()
        .get('/api/v1/agenda')
        .query({
          desde: new Date(Date.UTC(2032, 0, 1)).toISOString(),
          hasta: new Date(Date.UTC(2032, 0, 2)).toISOString(),
        })
        .set(arq.auth);
      expect(agenda.status).toBe(200);
      expect(agenda.body.ocupados).toEqual([]);

      await esperarA(async () => {
        const c = await ctx.prisma.conexionGoogle.findUnique({
          where: { usuarioId: arq.usuarioId },
        });
        return c?.estado === 'CON_ERROR';
      });
      await esperarA(
        async () =>
          ctx.dobles.notificador.de(arq.email, 'GOOGLE_CALENDAR_RECONECTAR')
            .length > 0,
      );
      const estado = await ctx
        .http()
        .get('/api/v1/integraciones/google-calendar')
        .set(arq.auth);
      expect(estado.body).toEqual({ conectada: true, estado: 'CON_ERROR' });
    });

    it('reconectar vuelve a CONECTADA', async () => {
      await conectar();
      await ctx.prisma.conexionGoogle.update({
        where: { usuarioId: arq.usuarioId },
        data: { estado: 'CON_ERROR' },
      });
      expect((await conectar()).body.estado).toBe('CONECTADA');
    });
  });

  describe('transferencia del rol (CA-4.9)', () => {
    afterEach(async () => {
      await ctx.prisma.usuario.updateMany({
        where: {
          perfil: 'ARQUITECTA',
          estado: 'ACTIVA',
          NOT: { email: 'arquitecta@pruebas.innovarq' },
        },
        data: { estado: 'BAJA' },
      });
      await arquitecta(ctx);
      arq = await iniciarSesion(ctx, (await arquitecta(ctx)).email);
    });

    it('al transferir se desconecta la saliente en la misma operación', async () => {
      await conectar();
      const nueva = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      const sis = await sesionComo(ctx, 'SISTEMA');
      const res = await ctx
        .http()
        .post('/api/v1/usuarios/transferir-arquitecta')
        .set(sis.auth)
        .send({ nuevaId: nueva.id, saliente: 'BLOQUEADA' });
      expect(res.status).toBe(200);
      expect(
        await ctx.prisma.conexionGoogle.findUnique({
          where: { usuarioId: arq.usuarioId },
        }),
      ).toBeNull();
      const registro = await ctx.prisma.registroAuditoria.findFirst({
        where: {
          accion: 'GOOGLE_CALENDAR_DESCONECTADO',
          entidadId: arq.usuarioId,
        },
        orderBy: { fecha: 'desc' },
      });
      expect(registro?.detalle).toMatchObject({ motivo: 'TRANSFERENCIA' });
      // T032: el token de la saliente se revoca en Google tras confirmar la transferencia.
      await esperarA(async () =>
        ctx.dobles.calendario.revocados.includes(refresh),
      );
    });

    it('al conectar la nueva Arquitecta se publican en su calendario las citas futuras (T039)', async () => {
      await conectar();
      const inicio = horario();
      const futura = await agendar(inicio);
      const anterior = await eventoDe(futura.body.id);
      expect(anterior.refreshToken).toBe(refresh);
      const pasada = await ctx.prisma.cita.create({
        data: {
          clienteId: (await crearCliente(ctx)).id,
          inicio: new Date(Date.UTC(2020, 0, 1, 13)),
          duracionMin: 60,
          motivo: 'PRIMERA_REUNION',
        },
      });

      const nueva = await crearUsuario(ctx, { perfil: 'DISENADOR' });
      const sis = await sesionComo(ctx, 'SISTEMA');
      await ctx
        .http()
        .post('/api/v1/usuarios/transferir-arquitecta')
        .set(sis.auth)
        .send({ nuevaId: nueva.id, saliente: 'BLOQUEADA' })
        .expect(200);
      // La transferencia suelta el evento: la cita queda esperando el calendario de la nueva.
      expect(
        (
          await ctx.prisma.cita.findUniqueOrThrow({
            where: { id: futura.body.id },
          })
        ).googleEventId,
      ).toBeNull();

      const sesionNueva = await iniciarSesion(ctx, nueva.email);
      const codigoNueva = `codigo-nueva-${Date.now()}`;
      const res = await ctx
        .http()
        .post('/api/v1/integraciones/google-calendar/conectar')
        .set(sesionNueva.auth)
        .send({ codigo: codigoNueva });
      expect(res.status).toBe(200);

      const publicado = await esperarA(async () => {
        const e = await eventoDe(futura.body.id);
        return e.refreshToken === `refresh-${codigoNueva}` ? e : undefined;
      });
      expect(publicado).toMatchObject({
        inicio,
        fin: new Date(inicio.getTime() + HORA),
        cancelado: false,
      });
      expect(publicado.id).not.toBe(anterior.id);
      // Las pasadas no se publican.
      expect(
        (await ctx.prisma.cita.findUniqueOrThrow({ where: { id: pasada.id } }))
          .googleEventId,
      ).toBeNull();
    }, 30_000);
  });
});
