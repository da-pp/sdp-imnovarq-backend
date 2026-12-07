// T016 · RF-7: Mi perfil.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

// PNG de 1x1.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

describe('Mi perfil (RF-7)', () => {
  let ctx: Contexto;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
  });

  afterAll(async () => {
    await ctx.cerrar();
  });

  const yo = (s: Sesion) => ctx.http().get('/api/v1/yo').set(s.auth);
  const editar = (s: Sesion, datos: Record<string, unknown>) =>
    ctx.http().patch('/api/v1/yo').set(s.auth).send(datos);

  it('muestra los datos propios sin secretos', async () => {
    const s = await sesionComo(ctx, 'DISENADOR');
    const res = await yo(s).expect(200);

    expect(res.body).toMatchObject({
      id: s.usuarioId,
      email: s.email,
      perfil: 'DISENADOR',
    });
    for (const secreto of ['passwordHash', 'totpSecret', 'googleSub']) {
      expect(res.body).not.toHaveProperty(secreto);
    }
  });

  it('edita sus datos permitidos (CA-7.1)', async () => {
    const s = await sesionComo(ctx, 'DISENADOR');
    const res = await editar(s, {
      nombre: 'Lía',
      apellido: 'Sosa',
      telefono: '+5491111111111',
    }).expect(200);
    expect(res.body).toMatchObject({
      nombre: 'Lía',
      apellido: 'Sosa',
      telefono: '+5491111111111',
    });
  });

  // T054 · CA-3.5: el teléfono es obligatorio para clientes y contactos.
  it.each(['CLIENTE', 'CONTACTO'] as const)(
    'un %s no puede dejar el teléfono vacío',
    async (perfil) => {
      const s = await sesionComo(ctx, perfil);
      await editar(s, { telefono: '+5491133333333' }).expect(200);
      const res = await editar(s, { telefono: null });
      esProblema(res, 400, 'VALIDACION');
      expect(res.body.errores).toContainEqual(
        expect.objectContaining({ campo: 'telefono' }),
      );
    },
  );

  it('un usuario interno sí puede borrar su teléfono', async () => {
    const s = await sesionComo(ctx, 'DISENADOR');
    await editar(s, { telefono: '+5491133333333' }).expect(200);
    const res = await editar(s, { telefono: null }).expect(200);
    expect(res.body.telefono).toBeNull();
  });

  it('no puede cambiar su email, perfil ni estado', async () => {
    const s = await sesionComo(ctx, 'DISENADOR');
    for (const campo of [
      { email: 'otro@x.com' },
      { perfil: 'ARQUITECTA' },
      { estado: 'ACTIVA' },
    ]) {
      esProblema(await editar(s, campo), 400, 'VALIDACION');
    }
  });

  it('el Contratista solo edita su teléfono (CA-7.1)', async () => {
    const s = await sesionComo(ctx, 'CONTRATISTA');
    await editar(s, { telefono: '+5491122222222' }).expect(200);

    const res = await editar(s, { nombre: 'Otro' });
    esProblema(res, 400, 'VALIDACION');
    expect(res.body.errores).toContainEqual(
      expect.objectContaining({ campo: 'nombre' }),
    );
  });

  it('guarda quién, qué (antes → después) y cuándo (CA-7.2)', async () => {
    const s = await sesionComo(ctx, 'DISENADOR');
    await editar(s, { telefono: '+5491133333333' }).expect(200);

    const historial = await ctx.prisma.historialDatoUsuario.findMany({
      where: { usuarioId: s.usuarioId },
    });
    expect(historial).toContainEqual(
      expect.objectContaining({
        campo: 'telefono',
        antes: null,
        despues: '+5491133333333',
        porId: s.usuarioId,
      }),
    );
    expect(historial[0].fecha).toBeInstanceOf(Date);
  });

  it('no guarda historial de campos que no cambiaron', async () => {
    const s = await sesionComo(ctx, 'DISENADOR');
    await editar(s, { telefono: '+5491144444444' });
    await editar(s, { telefono: '+5491144444444' });
    expect(
      await ctx.prisma.historialDatoUsuario.count({
        where: { usuarioId: s.usuarioId },
      }),
    ).toBe(1);
  });

  describe('Arquitecta: matrícula y firma (CA-7.3)', () => {
    it('carga su matrícula', async () => {
      const s = await sesionComo(ctx, 'ARQUITECTA');
      const res = await editar(s, { matricula: 'CPAU 12345' }).expect(200);
      expect(res.body.matricula).toBe('CPAU 12345');
    });

    it('otro perfil no tiene matrícula', async () => {
      const s = await sesionComo(ctx, 'DISENADOR');
      esProblema(await editar(s, { matricula: 'X' }), 400, 'VALIDACION');
    });

    it('sube su firma digitalizada', async () => {
      const s = await sesionComo(ctx, 'ARQUITECTA');
      const res = await ctx
        .http()
        .put('/api/v1/yo/firma')
        .set(s.auth)
        .attach('archivo', PNG, {
          filename: 'firma.png',
          contentType: 'image/png',
        })
        .expect(200);

      const guardado = ctx.dobles.almacenamiento.guardados.at(-1)!;
      expect(guardado).toMatchObject({ tipo: 'image/png' });
      expect(
        (
          await ctx.prisma.usuario.findUniqueOrThrow({
            where: { id: s.usuarioId },
          })
        ).firmaKey,
      ).toBe(guardado.key);
      expect(res.body.firmaCargada).toBe(true);
    });

    it('la firma debe ser una imagen', async () => {
      const s = await sesionComo(ctx, 'ARQUITECTA');
      const res = await ctx
        .http()
        .put('/api/v1/yo/firma')
        .set(s.auth)
        .attach('archivo', Buffer.from('no soy una imagen'), {
          filename: 'firma.txt',
          contentType: 'text/plain',
        });
      esProblema(res, 400, 'VALIDACION');
    });

    it('otro perfil no sube firma', async () => {
      const s = await sesionComo(ctx, 'DISENADOR');
      const res = await ctx
        .http()
        .put('/api/v1/yo/firma')
        .set(s.auth)
        .attach('archivo', PNG, {
          filename: 'firma.png',
          contentType: 'image/png',
        });
      esProblema(res, 403, 'SIN_PERMISO');
    });
  });

  describe('preferencias de notificación (CA-7.4)', () => {
    it('lista las preferencias marcando las obligatorias', async () => {
      const s = await sesionComo(ctx, 'ADMINISTRACION');
      const res = await ctx
        .http()
        .get('/api/v1/yo/notificaciones')
        .set(s.auth)
        .expect(200);

      expect(res.body.length).toBeGreaterThan(0);
      const obligatorias = res.body.filter(
        (p: { obligatoria: boolean }) => p.obligatoria,
      );
      expect(obligatorias.length).toBeGreaterThan(0);
      for (const p of obligatorias)
        expect(p).toMatchObject({ email: true, push: true });
    });

    it('puede desactivar una notificación no obligatoria', async () => {
      const s = await sesionComo(ctx, 'ADMINISTRACION');
      const lista = (
        await ctx.http().get('/api/v1/yo/notificaciones').set(s.auth)
      ).body;
      const opcional = lista.find(
        (p: { obligatoria: boolean }) => !p.obligatoria,
      );

      await ctx
        .http()
        .put('/api/v1/yo/notificaciones')
        .set(s.auth)
        .send([{ ...opcional, email: false }])
        .expect(200);
      const despues = (
        await ctx.http().get('/api/v1/yo/notificaciones').set(s.auth)
      ).body;
      expect(
        despues.find((p: { tipo: string }) => p.tipo === opcional.tipo).email,
      ).toBe(false);
    });

    it('no puede desactivar una obligatoria', async () => {
      const s = await sesionComo(ctx, 'ADMINISTRACION');
      const lista = (
        await ctx.http().get('/api/v1/yo/notificaciones').set(s.auth)
      ).body;
      const obligatoria = lista.find(
        (p: { obligatoria: boolean }) => p.obligatoria,
      );

      const res = await ctx
        .http()
        .put('/api/v1/yo/notificaciones')
        .set(s.auth)
        .send([{ ...obligatoria, email: false }]);
      esProblema(res, 409, 'NOTIFICACION_OBLIGATORIA');
    });
  });
});
