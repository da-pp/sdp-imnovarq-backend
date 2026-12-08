// T038 · Las respuestas reales cumplen los esquemas publicados en OpenAPI.
// Los esquemas son estrictos: un campo de más (por ejemplo, un secreto) falla.
import type { z } from 'zod';
import * as auth from '../../src/modules/auth/respuestas.js';
import * as auditoria from '../../src/modules/auditoria/respuestas.js';
import * as permisos from '../../src/modules/permisos/respuestas.js';
import * as soporte from '../../src/modules/soporte/respuestas.js';
import * as usuarios from '../../src/modules/usuarios/respuestas.js';
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { CLAVE, crearUsuario, emailUnico } from './apoyo/datos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

/** Valida el cuerpo y muestra los problemas si no cumple. */
function cumple(schema: z.ZodType, cuerpo: unknown) {
  const r = schema.safeParse(cuerpo);
  expect(r.success ? [] : r.error.issues).toEqual([]);
}

describe('Contrato de respuestas (T038)', () => {
  let ctx: Contexto;
  let sis: Sesion;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    sis = await sesionComo(ctx, 'SISTEMA');
  });

  afterAll(() => ctx.cerrar());

  it('sesión web y sesión de la app', async () => {
    const u = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const web = await ctx
      .http()
      .post('/api/v1/auth/login')
      .send({ email: u.email, password: CLAVE })
      .expect(200);
    cumple(auth.sesion, web.body);
    expect(web.body.refreshToken).toBeUndefined();

    const app = await ctx
      .http()
      .post('/api/v1/auth/login')
      .set('X-Cliente', 'app')
      .send({ email: u.email, password: CLAVE })
      .expect(200);
    cumple(auth.sesion, app.body);
    expect(app.body.refreshToken).toEqual(expect.any(String));
  });

  it('configuración y activación del 2FA', async () => {
    // Administración tiene 2FA obligatorio: el primer ingreso pide configurarlo.
    const u = await crearUsuario(ctx, { perfil: 'ADMINISTRACION' });
    const login = await ctx
      .http()
      .post('/api/v1/auth/login')
      .send({ email: u.email, password: CLAVE })
      .expect(401);
    const totp = await ctx
      .http()
      .post('/api/v1/auth/2fa/configurar')
      .send({ desafio: login.body.desafio, metodo: 'TOTP' })
      .expect(200);
    cumple(auth.configuracionDosfa, totp.body);

    const cliente = await sesionComo(ctx, 'CLIENTE');
    const activa = await ctx
      .http()
      .post('/api/v1/yo/2fa')
      .set(cliente.auth)
      .send({ metodo: 'EMAIL' })
      .expect(200);
    cumple(auth.activacionDosfa, activa.body);
  });

  it('Mi perfil y notificaciones', async () => {
    const yo = await ctx.http().get('/api/v1/yo').set(sis.auth).expect(200);
    cumple(usuarios.usuario, yo.body);

    const editado = await ctx
      .http()
      .patch('/api/v1/yo')
      .set(sis.auth)
      .send({ telefono: '1155550000' })
      .expect(200);
    cumple(usuarios.usuario, editado.body);

    const prefs = await ctx
      .http()
      .get('/api/v1/yo/notificaciones')
      .set(sis.auth)
      .expect(200);
    cumple(usuarios.preferencias, prefs.body);
  });

  it('usuarios: listado, alta y cambio de estado', async () => {
    const lista = await ctx
      .http()
      .get('/api/v1/usuarios?limit=5')
      .set(sis.auth)
      .expect(200);
    cumple(usuarios.paginaUsuarios, lista.body);

    const alta = await ctx
      .http()
      .post('/api/v1/usuarios')
      .set(sis.auth)
      .send({
        nombre: 'Nueva',
        apellido: 'Cuenta',
        email: emailUnico('contrato'),
        perfil: 'DISENADOR',
      })
      .expect(201);
    cumple(usuarios.usuario, alta.body);

    const baja = await ctx
      .http()
      .post(`/api/v1/usuarios/${alta.body.id}/baja`)
      .set(sis.auth)
      .expect(200);
    cumple(usuarios.usuario, baja.body);
  });

  it('permisos y auditoría', async () => {
    const matriz = await ctx
      .http()
      .get('/api/v1/permisos')
      .set(sis.auth)
      .expect(200);
    cumple(permisos.matrizPermisos, matriz.body);

    const fila = (
      matriz.body as {
        editable: boolean;
        permitido: boolean;
        perfil: string;
        recurso: string;
        accion: string;
      }[]
    ).find((f) => f.editable)!;
    const cambiar = (permitido: boolean) =>
      ctx
        .http()
        .put('/api/v1/permisos')
        .set(sis.auth)
        .send([
          {
            perfil: fila.perfil,
            recurso: fila.recurso,
            accion: fila.accion,
            permitido,
          },
        ]);
    const cambio = await cambiar(!fila.permitido).expect(200);
    cumple(permisos.cambiosPermisos, cambio.body);
    await cambiar(fila.permitido).expect(200);

    const registros = await ctx
      .http()
      .get('/api/v1/auditoria?limit=5')
      .set(sis.auth)
      .expect(200);
    cumple(auditoria.paginaAuditoria, registros.body);
  });

  it('soporte: pedido, consulta, aceptación y token', async () => {
    const destino = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    const pedido = await ctx
      .http()
      .post('/api/v1/soporte/solicitudes')
      .set(sis.auth)
      .send({ usuarioId: destino.id, motivo: 'Revisar su vista' })
      .expect(201);
    cumple(soporte.solicitudSoporte, pedido.body);

    const lista = await ctx
      .http()
      .get('/api/v1/soporte/solicitudes?limit=5')
      .set(sis.auth)
      .expect(200);
    cumple(soporte.paginaSolicitudes, lista.body);

    const una = await ctx
      .http()
      .get(`/api/v1/soporte/solicitudes/${pedido.body.id}`)
      .set(sis.auth)
      .expect(200);
    cumple(soporte.solicitudSoporte, una.body);

    const usuario = await iniciarSesion(ctx, destino.email);
    const aceptada = await ctx
      .http()
      .post(`/api/v1/soporte/solicitudes/${pedido.body.id}/aceptar`)
      .set(usuario.auth)
      .expect(200);
    cumple(soporte.solicitudSoporte, aceptada.body);

    const token = await ctx
      .http()
      .post(`/api/v1/soporte/solicitudes/${pedido.body.id}/token`)
      .set(sis.auth)
      .expect(200);
    cumple(soporte.tokenSoporte, token.body);
  });
});
