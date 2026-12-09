// T006 (spec 003, RF-1): catálogo de rubros e ítems, inactivación en lugar de
// borrado y margen calculado. Solo la Arquitecta (permisos.md: catálogo E).
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiPresupuestos } from './apoyo/presupuestos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Catálogo (RF-1)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let api: ReturnType<typeof apiPresupuestos>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiPresupuestos(ctx, arq);
  });

  afterAll(async () => {
    await ctx?.cerrar();
  });

  describe('rubros (CA-1.2)', () => {
    it('crea un rubro con su etapa por defecto y lo lista', async () => {
      const r = await api.rubro({ etapaDefecto: 'Instalaciones' });
      expect(r).toMatchObject({ etapaDefecto: 'Instalaciones' });
      const lista = await api.get('/rubros');
      expect(lista.status).toBe(200);
      expect(lista.body.map((x: { id: string }) => x.id)).toContain(r.id);
    });

    it('edita nombre, etapa y orden', async () => {
      const r = await api.rubro();
      const res = await api.patch(`/rubros/${r.id}`, {
        etapaDefecto: 'Obra gruesa',
        orden: 7,
      });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ etapaDefecto: 'Obra gruesa', orden: 7 });
    });

    it('rechaza un nombre repetido y datos faltantes', async () => {
      const r = await api.rubro();
      esProblema(
        await api.post('/rubros', { nombre: r.nombre, etapaDefecto: 'X' }),
        409,
        'RUBRO_DUPLICADO',
      );
      esProblema(
        await api.post('/rubros', { nombre: 'Sin etapa' }),
        400,
        'VALIDACION',
      );
    });
  });

  describe('ítems (CA-1.1, CA-1.3)', () => {
    it('crea un ítem con montos exactos y devuelve su margen en $ y %', async () => {
      const i = await api.itemCatalogo({
        costoMo: '100.00',
        precioMo: '150.00',
        costoMat: '50.00',
        precioMat: '80.00',
        rendimiento: '12.5',
      });
      expect(i).toMatchObject({
        descripcion: 'Pintura látex interior',
        unidad: 'm²',
        costoMo: '100.00',
        precioMo: '150.00',
        costoMat: '50.00',
        precioMat: '80.00',
        rendimiento: '12.500',
        estado: 'ACTIVO',
        // (150 + 80) − (100 + 50) = 80; 80 / 230 = 34,78 %
        margen: '80.00',
        margenPct: '34.78',
      });
      expect(i).toHaveProperty('actualizadoEn');
    });

    it('el alta es idempotente con el id generado en la app (Constitución VI)', async () => {
      const id = crypto.randomUUID();
      const rubroId = (await api.rubro()).id;
      const datos = {
        id,
        rubroId,
        descripcion: 'Enduido',
        unidad: 'm²',
        costoMo: '1',
        precioMo: '2',
        costoMat: '0',
        precioMat: '0',
      };
      expect((await api.post('/items-catalogo', datos)).status).toBe(201);
      const otra = await api.post('/items-catalogo', datos);
      expect(otra.status).toBe(200);
      expect(otra.body.id).toBe(id);
    });

    it.each([
      [{ descripcion: '' }, 'descripción vacía'],
      [{ descripcion: 'x'.repeat(301) }, 'descripción de más de 300'],
      [{ costoMo: '-1' }, 'monto negativo'],
      [{ precioMo: '1.234' }, 'más de dos decimales'],
      [{ precioMo: 150 }, 'monto como número (los montos viajan como texto)'],
      [{ rendimiento: '0' }, 'rendimiento en cero'],
      [{ unidad: '' }, 'sin unidad'],
    ] as [Record<string, unknown>, string][])(
      'rechaza %j (%s)',
      async (cambio) => {
        const rubroId = (await api.rubro()).id;
        const res = await api.post('/items-catalogo', {
          rubroId,
          descripcion: 'Ítem',
          unidad: 'un',
          costoMo: '1',
          precioMo: '2',
          costoMat: '0',
          precioMat: '0',
          ...cambio,
        });
        esProblema(res, 400, 'VALIDACION');
      },
    );

    it('rechaza un rubro inexistente', async () => {
      const res = await api.post('/items-catalogo', {
        rubroId: crypto.randomUUID(),
        descripcion: 'Ítem',
        unidad: 'un',
        costoMo: '1',
        precioMo: '2',
        costoMat: '0',
        precioMat: '0',
      });
      esProblema(res, 404, 'NO_ENCONTRADO');
    });

    it('busca por descripción o rubro', async () => {
      const r = await api.rubro();
      const buscado = await api.itemCatalogo({
        rubroId: r.id,
        descripcion: 'Colocación de toma doble zafiro',
      });
      const porTexto = await api.get('/items-catalogo?q=toma%20doble%20zafiro');
      expect(porTexto.body.map((x: { id: string }) => x.id)).toEqual([
        buscado.id,
      ]);
      const porRubro = await api.get(`/items-catalogo?rubroId=${r.id}`);
      expect(porRubro.body.map((x: { id: string }) => x.id)).toEqual([
        buscado.id,
      ]);
    });

    it('edita un ítem y el margen se recalcula', async () => {
      const i = await api.itemCatalogo();
      const res = await api.patch(`/items-catalogo/${i.id}`, {
        precioMo: '250.00',
      });
      expect(res.status).toBe(200);
      // (250 + 80) − 150 = 180; 180 / 330 = 54,55 %
      expect(res.body).toMatchObject({
        precioMo: '250.00',
        margen: '180.00',
        margenPct: '54.55',
      });
    });
  });

  describe('inactivación (CA-1.4)', () => {
    it('un ítem inactivo deja de ofrecerse pero se puede listar y reactivar', async () => {
      const r = await api.rubro();
      const i = await api.itemCatalogo({ rubroId: r.id });
      const inactivo = await api.post(`/items-catalogo/${i.id}/inactivar`);
      expect(inactivo.status).toBe(200);
      expect(inactivo.body.estado).toBe('INACTIVO');

      const ofrecidos = await api.get(`/items-catalogo?rubroId=${r.id}`);
      expect(ofrecidos.body).toEqual([]);
      const todos = await api.get(
        `/items-catalogo?rubroId=${r.id}&incluirInactivos=true`,
      );
      expect(todos.body.map((x: { id: string }) => x.id)).toEqual([i.id]);

      const activo = await api.post(`/items-catalogo/${i.id}/reactivar`);
      expect(activo.body.estado).toBe('ACTIVO');
    });

    it('no se puede agregar un ítem inactivo a un presupuesto', async () => {
      const i = await api.itemCatalogo();
      await api.post(`/items-catalogo/${i.id}/inactivar`);
      const p = await api.crear();
      const amb = await api.ambiente(p.id);
      const res = await api.post(
        `/presupuestos/${p.id}/ambientes/${amb.id}/items`,
        {
          itemCatalogoId: i.id,
          cantidad: '1',
        },
      );
      esProblema(res, 409, 'ITEM_INACTIVO');
    });

    it('no hay forma de borrar un ítem del catálogo', async () => {
      const i = await api.itemCatalogo();
      expect((await api.del(`/items-catalogo/${i.id}`)).status).toBe(404);
      expect(await ctx.prisma.itemCatalogo.count({ where: { id: i.id } })).toBe(
        1,
      );
    });

    it('inactivar dos veces es un 409 de transición', async () => {
      const i = await api.itemCatalogo();
      await api.post(`/items-catalogo/${i.id}/inactivar`);
      esProblema(
        await api.post(`/items-catalogo/${i.id}/inactivar`),
        409,
        'TRANSICION_INVALIDA',
      );
    });
  });

  describe('permisos', () => {
    it.each([
      'ADMINISTRACION',
      'CLIENTE',
      'DISENADOR',
      'CONTRATISTA',
      'SISTEMA',
    ] as const)(
      '%s no ve ni edita el catálogo (tiene costos)',
      async (perfil) => {
        const s = await sesionComo(ctx, perfil);
        esProblema(
          await ctx.http().get('/api/v1/items-catalogo').set(s.auth),
          403,
          'SIN_PERMISO',
        );
        esProblema(
          await ctx
            .http()
            .post('/api/v1/rubros')
            .set(s.auth)
            .send({ nombre: 'x', etapaDefecto: 'y' }),
          403,
          'SIN_PERMISO',
        );
      },
    );
  });
});
