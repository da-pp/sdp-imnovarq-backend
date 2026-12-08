// T009 (spec 003): creación desde blanco, plantilla, duplicado y relevamiento
// (RF-5, RF-11), adicional vinculado (CA-5.2), numeración `PRE-AAAA-NNNN vN`
// (CA-5.4) y fichas inactivas (D-023).
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearCliente } from './apoyo/datos.js';
import { apiPresupuestos } from './apoyo/presupuestos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Crear un presupuesto (RF-5)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiPresupuestos>;
  const anio = () => new Date().getFullYear();

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiPresupuestos(ctx, arq);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  describe('en blanco (CA-5.1, CA-5.3)', () => {
    it('nace en Borrador, versión 1, con la vigencia por defecto y el número del año', async () => {
      const p = await api.crear({ tipo: 'OBRA' });
      expect(p).toMatchObject({
        estado: 'BORRADOR',
        version: 1,
        tipo: 'OBRA',
        moneda: 'ARS',
        vigenciaDias: 7,
        objeto: 'Reforma integral baño y cocina',
        esAdicional: false,
        ambientes: [],
        partidas: [],
        cuotas: [],
      });
      expect(p.numero).toMatch(new RegExp(`^PRE-${anio()}-\\d{4}$`));
      expect(p.codigo).toBe(`${p.numero} v1`);
      expect(p.totales).toMatchObject({ subtotal: '0.00', total: '0.00' });
      expect(p).toHaveProperty('actualizadoEn');
      expect(
        await ctx.prisma.registroAuditoria.count({
          where: { accion: 'PRESUPUESTO_CREADO', entidadId: p.id },
        }),
      ).toBe(1);
    });

    it('un encargo admite USD; una obra no (Constitución VII)', async () => {
      const e = await api.crear({ tipo: 'ENCARGO', moneda: 'USD' });
      expect(e.moneda).toBe('USD');
      const cliente = await crearCliente(ctx);
      esProblema(
        await api.post('/presupuestos', {
          clienteId: cliente.id,
          tipo: 'OBRA',
          moneda: 'USD',
          objeto: 'x',
          direccion: 'y',
          origen: { tipo: 'BLANCO' },
        }),
        400,
        'VALIDACION',
      );
    });

    it('valida los datos obligatorios', async () => {
      const cliente = await crearCliente(ctx);
      for (const falta of ['tipo', 'objeto', 'direccion', 'origen']) {
        const datos: Record<string, unknown> = {
          clienteId: cliente.id,
          tipo: 'OBRA',
          objeto: 'x',
          direccion: 'y',
          origen: { tipo: 'BLANCO' },
        };
        delete datos[falta];
        esProblema(await api.post('/presupuestos', datos), 400, 'VALIDACION');
      }
      esProblema(
        await api.post('/presupuestos', {
          clienteId: crypto.randomUUID(),
          tipo: 'OBRA',
          objeto: 'x',
          direccion: 'y',
          origen: { tipo: 'BLANCO' },
        }),
        404,
        'NO_ENCONTRADO',
      );
    });

    it('el alta es idempotente con el id de la app y no consume otro número', async () => {
      const id = crypto.randomUUID();
      const p = await api.crear({ id });
      const otra = await api.post('/presupuestos', {
        id,
        clienteId: p.clienteId,
        tipo: 'OBRA',
        objeto: p.objeto,
        direccion: p.direccion,
        origen: { tipo: 'BLANCO' },
      });
      expect(otra.status).toBe(200);
      expect(otra.body.numero).toBe(p.numero);
      const siguiente = await api.crear();
      expect(Number(siguiente.numero.slice(-4))).toBe(
        Number(p.numero.slice(-4)) + 1,
      );
    });
  });

  describe('numeración (CA-5.4)', () => {
    it('es correlativa y no se repite aunque se creen varios a la vez', async () => {
      const cliente = await crearCliente(ctx);
      const numeros = await Promise.all(
        Array.from({ length: 6 }, () =>
          api
            .crear({ clienteId: cliente.id })
            .then((p) => Number(p.numero.slice(-4))),
        ),
      );
      const ordenados = [...numeros].sort((a, b) => a - b);
      expect(new Set(numeros).size).toBe(6);
      expect(ordenados.at(-1)! - ordenados[0]).toBe(5);
    });
  });

  describe('duplicar (CA-5.1, CA-11.1)', () => {
    it('copia todo a un borrador nuevo, con otro número, para otro cliente', async () => {
      const original = await api.obraLista();
      const otroCliente = await crearCliente(ctx);
      const res = await api.post(`/presupuestos/${original.id}/duplicar`, {
        clienteId: otroCliente.id,
      });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        estado: 'BORRADOR',
        version: 1,
        clienteId: otroCliente.id,
        versionAnteriorId: null,
      });
      expect(res.body.numero).not.toBe(original.numero);
      expect(res.body.ambientes[0].items[0]).toMatchObject({
        descripcion: 'Demolición de revestimientos',
        cantidad: '10.000',
      });
      expect(res.body.ambientes[0].id).not.toBe(
        (await api.get(`/presupuestos/${original.id}`)).body.ambientes[0].id,
      );
      expect(res.body.totales.total).toBe('1000.00');
    });

    it('también desde el alta, con origen DUPLICADO, y sirve con presupuestos enviados', async () => {
      const original = await api.obraLista();
      await api.enviar(original.id);
      const copia = await api.crear({
        origen: { tipo: 'DUPLICADO', presupuestoId: original.id },
      });
      expect(copia.estado).toBe('BORRADOR');
      expect(copia.totales.total).toBe('1000.00');
    });
  });

  describe('desde un relevamiento (CA-5.1, 002/CA-5.7)', () => {
    it('propone los ambientes relevados', async () => {
      const cliente = await crearCliente(ctx);
      const rel = await ctx
        .http()
        .post('/api/v1/relevamientos')
        .set(arq.auth)
        .send({
          clienteId: cliente.id,
          direccion: 'Calle Falsa 123',
        });
      expect(rel.status).toBe(201);
      for (const amb of [
        { tipo: 'COCINA' },
        { tipo: 'BANO', nombre: 'Baño de servicio' },
      ])
        expect(
          (
            await ctx
              .http()
              .post(`/api/v1/relevamientos/${rel.body.id}/ambientes`)
              .set(arq.auth)
              .send(amb)
          ).status,
        ).toBe(201);

      const p = await api.crear({
        clienteId: cliente.id,
        origen: { tipo: 'RELEVAMIENTO', relevamientoId: rel.body.id },
      });
      expect(p.ambientes.map((a: { nombre: string }) => a.nombre)).toEqual([
        'Cocina',
        'Baño de servicio',
      ]);
      expect(p.relevamientoId).toBe(rel.body.id);
    });

    it('el relevamiento tiene que ser del mismo cliente', async () => {
      const rel = await ctx
        .http()
        .post('/api/v1/relevamientos')
        .set(arq.auth)
        .send({
          clienteId: (await crearCliente(ctx)).id,
          direccion: 'Otra',
        });
      const res = await api.post('/presupuestos', {
        clienteId: (await crearCliente(ctx)).id,
        tipo: 'OBRA',
        objeto: 'x',
        direccion: 'y',
        origen: { tipo: 'RELEVAMIENTO', relevamientoId: rel.body.id },
      });
      esProblema(res, 409, 'RELEVAMIENTO_DE_OTRO_CLIENTE');
    });
  });

  describe('adicional (CA-5.2)', () => {
    it('queda vinculado a la obra', async () => {
      const obraId = crypto.randomUUID();
      const p = await api.crear({ obraId });
      expect(p).toMatchObject({ obraId, esAdicional: true });
    });
  });

  describe('fichas inactivas (D-023)', () => {
    it('no se crea un presupuesto para una ficha inactiva', async () => {
      const cliente = await crearCliente(ctx, { estado: 'INACTIVO' });
      esProblema(
        await api.post('/presupuestos', {
          clienteId: cliente.id,
          tipo: 'OBRA',
          objeto: 'x',
          direccion: 'y',
          origen: { tipo: 'BLANCO' },
        }),
        409,
        'CLIENTE_INACTIVO',
      );
    });

    it('tampoco se envía si la ficha se inactivó después', async () => {
      const p = await api.obraLista();
      await ctx.prisma.cliente.update({
        where: { id: p.clienteId },
        data: { estado: 'INACTIVO' },
      });
      esProblema(
        await api.post(`/presupuestos/${p.id}/enviar`),
        409,
        'CLIENTE_INACTIVO',
      );
    });
  });

  describe('en la ficha del cliente (002/CA-2.1)', () => {
    it('la ficha y la línea de tiempo muestran la versión vigente de cada presupuesto', async () => {
      const cliente = await crearCliente(ctx);
      const p = await api.obraLista({ clienteId: cliente.id });
      const ficha = await ctx
        .http()
        .get(`/api/v1/clientes/${cliente.id}`)
        .set(arq.auth);
      expect(ficha.status).toBe(200);
      expect(JSON.stringify(ficha.body)).toContain(p.id);
    });
  });

  describe('permisos', () => {
    it.each([
      'ADMINISTRACION',
      'CLIENTE',
      'DISENADOR',
      'CONTRATISTA',
      'SISTEMA',
    ] as const)('%s no crea presupuestos', async (perfil) => {
      const s = await sesionComo(ctx, perfil);
      esProblema(
        await ctx.http().post('/api/v1/presupuestos').set(s.auth).send({}),
        403,
        'SIN_PERMISO',
      );
    });
  });
});
