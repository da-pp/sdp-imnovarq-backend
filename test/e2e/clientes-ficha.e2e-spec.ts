// T007 · RF-2: ficha del cliente con su línea de tiempo, búsqueda y filtros.
// Presupuestos y obras llegan por puertos vacíos hasta las specs 003 y 005.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import {
  crearCliente,
  crearClienteConCuenta,
  crearUsuario,
} from './apoyo/datos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Ficha del cliente (RF-2)', () => {
  let ctx: Contexto;
  let arq: Sesion;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000);

  describe('ficha y línea de tiempo (CA-2.1)', () => {
    it('muestra datos, contactos adicionales, citas y relevamientos; presupuestos y obras vacíos por ahora', async () => {
      const { ficha } = await crearClienteConCuenta(ctx);
      const contacto = await crearUsuario(ctx, { perfil: 'CONTACTO' });
      await ctx.prisma.contactoAdicional.create({
        data: {
          usuarioId: contacto.id,
          clienteId: ficha.id,
          relacion: 'Pareja',
          permiso: 'SOLO_LECTURA',
        },
      });
      const cita = await ctx.prisma.cita.create({
        data: {
          clienteId: ficha.id,
          inicio: hace(10),
          duracionMin: 60,
          motivo: 'PRIMERA_REUNION',
          estado: 'REALIZADA',
        },
      });
      const relevamiento = await ctx.prisma.relevamiento.create({
        data: {
          clienteId: ficha.id,
          citaId: cita.id,
          direccion: 'Av. Siempreviva 742',
        },
      });

      const res = await ctx
        .http()
        .get(`/api/v1/clientes/${ficha.id}`)
        .set(arq.auth);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: ficha.id,
        estado: 'ACTIVO',
        tieneCuenta: true,
        contactosAdicionales: [
          expect.objectContaining({
            usuarioId: contacto.id,
            relacion: 'Pareja',
            permiso: 'SOLO_LECTURA',
          }),
        ],
        citas: [expect.objectContaining({ id: cita.id, estado: 'REALIZADA' })],
        relevamientos: [
          expect.objectContaining({
            id: relevamiento.id,
            direccion: 'Av. Siempreviva 742',
          }),
        ],
        presupuestos: [],
        obras: [],
      });
    });

    it('la línea de tiempo ordena todo por fecha, lo más reciente primero', async () => {
      const ficha = await crearCliente(ctx);
      const vieja = await ctx.prisma.cita.create({
        data: {
          clienteId: ficha.id,
          inicio: hace(30),
          duracionMin: 30,
          motivo: 'PRIMERA_REUNION',
          estado: 'REALIZADA',
        },
      });
      const relevamiento = await ctx.prisma.relevamiento.create({
        data: {
          clienteId: ficha.id,
          direccion: 'Calle 1',
          createdAt: hace(20),
        },
      });
      const nueva = await ctx.prisma.cita.create({
        data: {
          clienteId: ficha.id,
          inicio: hace(5),
          duracionMin: 30,
          motivo: 'PRESENTACION_PRESUPUESTO',
        },
      });

      const res = await ctx
        .http()
        .get(`/api/v1/clientes/${ficha.id}/linea-de-tiempo`)
        .set(arq.auth);
      expect(res.status).toBe(200);
      expect(
        res.body.eventos.map((e: { tipo: string; id: string }) => [
          e.tipo,
          e.id,
        ]),
      ).toEqual([
        ['CITA', nueva.id],
        ['RELEVAMIENTO', relevamiento.id],
        ['CITA', vieja.id],
      ]);
      for (const e of res.body.eventos) expect(typeof e.fecha).toBe('string');
    });

    it('una ficha inexistente es 404', async () => {
      esProblema(
        await ctx.http().get(`/api/v1/clientes/${randomUUID()}`).set(arq.auth),
        404,
        'NO_ENCONTRADO',
      );
    });
  });

  describe('búsqueda y filtros (CA-2.3, CA-1.5)', () => {
    // Un apellido propio de esta corrida para no ver clientes de otros archivos.
    const marca = `Zeta${randomUUID().slice(0, 6)}`;
    let potencial: {
      id: string;
      email: string | null;
      telefonoE164: string | null;
    };
    let activo: { id: string };
    let inactivo: { id: string };

    beforeAll(async () => {
      const crear = (estado: 'POTENCIAL' | 'ACTIVO' | 'INACTIVO') =>
        ctx.prisma.cliente.create({
          data: {
            nombre: estado,
            apellido: marca,
            email: `${estado.toLowerCase()}-${marca}@prueba.com`,
            telefonoE164: `+54911${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
            estado,
          },
        });
      potencial = await crear('POTENCIAL');
      activo = await crear('ACTIVO');
      inactivo = await crear('INACTIVO');
      await ctx.prisma.relevamiento.create({
        data: { clienteId: activo.id, direccion: `Pasaje ${marca} 123` },
      });
    });

    const buscar = (query: Record<string, string>) =>
      ctx.http().get('/api/v1/clientes').query(query).set(arq.auth);
    const ids = (res: { body: { items: { id: string }[] } }) =>
      res.body.items.map((c) => c.id).sort();

    it('por nombre o apellido, sin los inactivos', async () => {
      const res = await buscar({ q: marca });
      expect(res.status).toBe(200);
      expect(ids(res)).toEqual([potencial.id, activo.id].sort());
    });

    it('los inactivos aparecen solo al filtrar por ese estado', async () => {
      expect(ids(await buscar({ q: marca, estado: 'INACTIVO' }))).toEqual([
        inactivo.id,
      ]);
      expect(ids(await buscar({ q: marca, estado: 'POTENCIAL' }))).toEqual([
        potencial.id,
      ]);
    });

    it('por email, teléfono o dirección de obra', async () => {
      expect(ids(await buscar({ q: potencial.email! }))).toEqual([
        potencial.id,
      ]);
      expect(
        ids(await buscar({ q: potencial.telefonoE164!.slice(-8) })),
      ).toEqual([potencial.id]);
      expect(ids(await buscar({ q: `Pasaje ${marca}` }))).toEqual([activo.id]);
      // N-048: un texto con dígitos no busca por teléfono.
      expect(
        ids(await buscar({ q: `Calle ${potencial.telefonoE164!.slice(-8)}` })),
      ).toEqual([]);
    });

    it('pagina con cursor', async () => {
      const primera = await buscar({ q: marca, limit: '1' });
      expect(primera.body.items).toHaveLength(1);
      expect(primera.body.siguienteCursor).toEqual(expect.any(String));
      const segunda = await buscar({
        q: marca,
        limit: '1',
        cursor: primera.body.siguienteCursor,
      });
      expect(segunda.body.items).toHaveLength(1);
      expect(segunda.body.items[0].id).not.toBe(primera.body.items[0].id);
    });
  });
});
