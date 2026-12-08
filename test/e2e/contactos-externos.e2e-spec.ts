// T013 · RF-6: contactos sin usuario ligados a un cliente o a una obra.
// Nunca obtienen acceso (CA-6.2): ninguna ruta de autenticación los conoce.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearCliente, emailUnico } from './apoyo/datos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Contactos externos (RF-6)', () => {
  let ctx: Contexto;
  let arq: Sesion;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  const alta = (datos: Record<string, unknown>, s: Sesion = arq) =>
    ctx.http().post('/api/v1/contactos-externos').set(s.auth).send(datos);

  it('carga nombre, rol, teléfono, email y notas para un cliente (CA-6.1)', async () => {
    const cliente = await crearCliente(ctx);
    const email = emailUnico('encargado');
    const res = await alta({
      clienteId: cliente.id,
      nombre: 'Rubén',
      rol: 'Encargado del edificio',
      telefono: '+5491144445555',
      email,
      notas: 'Atiende de 8 a 12',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      clienteId: cliente.id,
      obraId: null,
      nombre: 'Rubén',
      rol: 'Encargado del edificio',
      email,
      notas: 'Atiende de 8 a 12',
    });

    const lista = await ctx
      .http()
      .get('/api/v1/contactos-externos')
      .query({ clienteId: cliente.id })
      .set(arq.auth);
    expect(lista.status).toBe(200);
    expect(lista.body.items.map((c: { id: string }) => c.id)).toEqual([
      res.body.id,
    ]);
  });

  it('también se liga a una obra (spec 005, sin clave foránea todavía)', async () => {
    const obraId = randomUUID();
    const res = await alta({ obraId, nombre: 'Vecina del 3.º', rol: 'Vecina' });
    expect(res.status).toBe(201);
    expect(res.body.obraId).toBe(obraId);
  });

  it('sin cliente ni obra, o sin nombre, es un error de validación', async () => {
    esProblema(await alta({ nombre: 'Suelto' }), 400, 'VALIDACION');
    esProblema(
      await alta({ clienteId: (await crearCliente(ctx)).id }),
      400,
      'VALIDACION',
    );
  });

  it('a un cliente inexistente es 404', async () => {
    esProblema(
      await alta({ clienteId: randomUUID(), nombre: 'X' }),
      404,
      'NO_ENCONTRADO',
    );
  });

  it('a un cliente Inactivo es 409 CLIENTE_INACTIVO (H15)', async () => {
    const inactivo = await crearCliente(ctx, { estado: 'INACTIVO' });
    esProblema(
      await alta({ clienteId: inactivo.id, nombre: 'X' }),
      409,
      'CLIENTE_INACTIVO',
    );
    expect(
      await ctx.prisma.contactoExterno.count({
        where: { clienteId: inactivo.id },
      }),
    ).toBe(0);
  });

  it('solo la Arquitecta los gestiona', async () => {
    const disenador = await sesionComo(ctx, 'DISENADOR');
    esProblema(
      await alta(
        { clienteId: (await crearCliente(ctx)).id, nombre: 'X' },
        disenador,
      ),
      403,
      'SIN_PERMISO',
    );
  });

  it('nunca obtiene acceso al sistema (CA-6.2)', async () => {
    const email = emailUnico('externo');
    const res = await alta({
      clienteId: (await crearCliente(ctx)).id,
      nombre: 'Proveedor',
      email,
    });
    expect(res.status).toBe(201);

    expect(
      await ctx.prisma.usuario.findUnique({ where: { email } }),
    ).toBeNull();
    esProblema(
      await ctx
        .http()
        .post('/api/v1/auth/login')
        .send({ email, password: 'cualquier-clave-123' }),
      401,
      'CREDENCIALES_INVALIDAS',
    );
    // La recuperación responde igual que siempre pero no envía nada.
    const recuperar = await ctx
      .http()
      .post('/api/v1/auth/recuperar')
      .send({ email });
    expect(recuperar.status).toBeLessThan(300);
    expect(ctx.dobles.notificador.de(email)).toEqual([]);
  });
});
