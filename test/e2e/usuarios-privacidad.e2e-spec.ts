// T048 · CA-1.5: en la lista de usuarios y en soporte, Sis ve enmascarados el
// email y el teléfono de clientes y contactos; completos solo en modo soporte.
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

type UsuarioApi = { id: string; email: string; telefono: string | null };

describe('Privacidad de clientes y contactos para Sis (CA-1.5)', () => {
  let ctx: Contexto;
  let sis: Sesion;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    sis = await sesionComo(ctx, 'SISTEMA');
  });

  afterAll(async () => {
    await ctx.cerrar();
  });

  async function conTelefono(perfil: 'CLIENTE' | 'CONTACTO' | 'DISENADOR') {
    const u = await crearUsuario(ctx, { perfil });
    return ctx.prisma.usuario.update({
      where: { id: u.id },
      data: { telefono: '+54 9 11 5555-4521' },
    });
  }

  const listar = (perfil: string, s: Sesion = sis) =>
    ctx
      .http()
      .get('/api/v1/usuarios')
      .query({ perfil, limit: 100 })
      .set(s.auth)
      .expect(200);

  it.each(['CLIENTE', 'CONTACTO'] as const)(
    'un %s aparece con email y teléfono enmascarados',
    async (perfil) => {
      const u = await conTelefono(perfil);
      const res = await listar(perfil);
      const fila: UsuarioApi = res.body.items.find(
        (x: UsuarioApi) => x.id === u.id,
      );
      expect(fila.email).toBe(`${u.email[0]}***@prueba.com`);
      expect(fila.telefono).toBe('***4521');
      expect(JSON.stringify(res.body)).not.toContain(u.email);
    },
  );

  it('los usuarios internos se ven completos', async () => {
    const u = await conTelefono('DISENADOR');
    const fila: UsuarioApi = (await listar('DISENADOR')).body.items.find(
      (x: UsuarioApi) => x.id === u.id,
    );
    expect(fila.email).toBe(u.email);
    expect(fila.telefono).toBe('+54 9 11 5555-4521');
  });

  it('las acciones sobre un cliente también responden enmascarado', async () => {
    const u = await conTelefono('CLIENTE');
    const res = await ctx
      .http()
      .post(`/api/v1/usuarios/${u.id}/bloquear`)
      .set(sis.auth)
      .expect(200);
    expect(res.body.email).not.toBe(u.email);
    expect(res.body.telefono).toBe('***4521');
  });

  it('la Arquitecta (lectura de cuentas) ve los datos completos', async () => {
    const u = await conTelefono('CLIENTE');
    const arq = await sesionComo(ctx, 'ARQUITECTA');
    const fila: UsuarioApi = (await listar('CLIENTE', arq)).body.items.find(
      (x: UsuarioApi) => x.id === u.id,
    );
    expect(fila.email).toBe(u.email);
  });

  describe('solicitudes de soporte', () => {
    it('Sis ve enmascarado el email del cliente; el cliente ve el suyo completo', async () => {
      const u = await conTelefono('CLIENTE');
      const creada = await ctx
        .http()
        .post('/api/v1/soporte/solicitudes')
        .set(sis.auth)
        .send({ usuarioId: u.id, motivo: 'No puede ver su presupuesto' })
        .expect(201);

      const deSis = await ctx
        .http()
        .get(`/api/v1/soporte/solicitudes/${creada.body.id}`)
        .set(sis.auth)
        .expect(200);
      expect(deSis.body.usuario.email).toBe(`${u.email[0]}***@prueba.com`);

      const lista = await ctx
        .http()
        .get('/api/v1/soporte/solicitudes')
        .set(sis.auth)
        .expect(200);
      expect(JSON.stringify(lista.body)).not.toContain(u.email);

      const cliente = await iniciarSesion(ctx, u.email);
      const propia = await ctx
        .http()
        .get(`/api/v1/soporte/solicitudes/${creada.body.id}`)
        .set(cliente.auth)
        .expect(200);
      expect(propia.body.usuario.email).toBe(u.email);
    });
  });
});
