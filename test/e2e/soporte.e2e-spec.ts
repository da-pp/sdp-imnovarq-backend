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
});
