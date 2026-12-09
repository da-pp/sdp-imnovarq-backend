// T014 · Recorte dentro del recurso Clientes, citas, relevamiento: lo que la
// matriz no alcanza a decir (test/visibilidad/clientes.spec.ts tiene la matriz).
// Administración lee solo la ficha (contacto y fiscales); el cliente ve lo
// suyo; Sis no ve datos de clientes.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearCliente, crearClienteConCuenta } from './apoyo/datos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Visibilidad de clientes, citas y relevamientos', () => {
  let ctx: Contexto;
  let ficha: { id: string };
  let citaId: string;
  let relevamientoId: string;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    ficha = await crearCliente(ctx);
    citaId = (
      await ctx.prisma.cita.create({
        data: {
          clienteId: ficha.id,
          inicio: new Date(Date.UTC(2035, 5, 1, 13)),
          duracionMin: 60,
          motivo: 'PRIMERA_REUNION',
        },
      })
    ).id;
    relevamientoId = (
      await ctx.prisma.relevamiento.create({
        data: { clienteId: ficha.id, direccion: 'Calle Falsa 123' },
      })
    ).id;
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  const get = (s: Sesion, ruta: string) =>
    ctx.http().get(`/api/v1/${ruta}`).set(s.auth);

  describe('Administración: solo la ficha', () => {
    let adm: Sesion;
    beforeAll(async () => {
      adm = await sesionComo(ctx, 'ADMINISTRACION');
    });

    it('lista y lee la ficha con datos de contacto y fiscales, sin citas ni relevamientos', async () => {
      expect((await get(adm, 'clientes')).status).toBe(200);
      const res = await get(adm, `clientes/${ficha.id}`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: ficha.id,
        email: expect.any(String),
        telefono: expect.any(String),
      });
      for (const clave of [
        'citas',
        'relevamientos',
        'contactosAdicionales',
        'presupuestos',
        'obras',
      ])
        expect(res.body, clave).not.toHaveProperty(clave);
    });

    it('no ve la línea de tiempo, la agenda, las citas ni los relevamientos', async () => {
      for (const ruta of [
        `clientes/${ficha.id}/linea-de-tiempo`,
        'agenda?desde=2035-06-01T00:00:00.000Z&hasta=2035-06-02T00:00:00.000Z',
        `relevamientos/${relevamientoId}`,
      ])
        esProblema(await get(adm, ruta), 403, 'SIN_PERMISO');
    });

    it('no escribe', async () => {
      esProblema(
        await ctx
          .http()
          .patch(`/api/v1/clientes/${ficha.id}`)
          .set(adm.auth)
          .send({ horarioContacto: 'x' }),
        403,
        'SIN_PERMISO',
      );
      esProblema(
        await ctx.http().post(`/api/v1/citas/${citaId}/realizar`).set(adm.auth),
        403,
        'SIN_PERMISO',
      );
    });
  });

  describe('Cliente: lo suyo', () => {
    it('ve su ficha y no la de otros; no lista clientes ni ve la agenda', async () => {
      const { usuario, ficha: propia } = await crearClienteConCuenta(ctx);
      const s = await iniciarSesion(ctx, usuario.email);
      expect((await get(s, `clientes/${propia.id}`)).status).toBe(200);
      esProblema(await get(s, `clientes/${ficha.id}`), 404, 'NO_ENCONTRADO');
      esProblema(await get(s, 'clientes'), 403, 'SIN_PERMISO');
      esProblema(
        await get(
          s,
          'agenda?desde=2035-06-01T00:00:00.000Z&hasta=2035-06-02T00:00:00.000Z',
        ),
        403,
        'SIN_PERMISO',
      );
      esProblema(
        await get(s, `relevamientos/${relevamientoId}`),
        404,
        'NO_ENCONTRADO',
      );
    });
  });

  describe('Sis y Diseñador: nada', () => {
    it.each(['SISTEMA', 'DISENADOR'] as const)(
      '%s no ve clientes, citas ni relevamientos',
      async (perfil) => {
        const s = await sesionComo(ctx, perfil);
        for (const ruta of [
          'clientes',
          `clientes/${ficha.id}`,
          'agenda?desde=2035-06-01T00:00:00.000Z&hasta=2035-06-02T00:00:00.000Z',
          `relevamientos/${relevamientoId}`,
        ])
          esProblema(await get(s, ruta), 403, 'SIN_PERMISO');
      },
    );
  });
});
