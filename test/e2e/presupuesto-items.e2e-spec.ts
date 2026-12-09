// T010 (spec 003): ítems de obra (RF-6) y partidas de encargo en ARS y USD
// (RF-7), con los totales de la calculadora en cada respuesta.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiPresupuestos } from './apoyo/presupuestos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Ítems y partidas (RF-6, RF-7)', () => {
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

  describe('ítems de obra (RF-6)', () => {
    it('copia el ítem del catálogo con sus valores y permite ajustarlos solo acá (CA-6.1)', async () => {
      const cat = await api.itemCatalogo({ rendimiento: '20' });
      const p = await api.crear();
      const amb = await api.ambiente(p.id);
      const i = await api.item(p.id, amb.id, {
        itemCatalogoId: cat.id,
        cantidad: '12.5',
      });
      expect(i).toMatchObject({
        itemCatalogoId: cat.id,
        rubroId: cat.rubroId,
        descripcion: 'Pintura látex interior',
        unidad: 'm²',
        cantidad: '12.500',
        costoMo: '100.00',
        precioMo: '150.00',
        rendimiento: '20.000',
        // 12,5 × (150 + 80)
        precio: '2875.00',
      });

      const ajustado = await api.patch(`/presupuestos/${p.id}/items/${i.id}`, {
        precioMo: '170.00',
        descripcion: 'Pintura látex interior, dos manos',
      });
      expect(ajustado.status).toBe(200);
      expect(ajustado.body).toMatchObject({
        precioMo: '170.00',
        precio: '3125.00',
      });
      const catalogo = (await api.get(`/items-catalogo?rubroId=${cat.rubroId}`))
        .body[0];
      expect(catalogo).toMatchObject({
        precioMo: '150.00',
        descripcion: 'Pintura látex interior',
      });
    });

    it('ítem libre con la opción de guardarlo en el catálogo (CA-6.2)', async () => {
      const r = await api.rubro();
      const p = await api.crear();
      const amb = await api.ambiente(p.id);
      const libre = await api.item(p.id, amb.id, {
        rubroId: r.id,
        descripcion: 'Nicho en durlock',
        unidad: 'un',
        cantidad: '1',
        costoMo: '30000',
        precioMo: '45000',
        costoMat: '10000',
        precioMat: '15000',
        guardarEnCatalogo: true,
      });
      expect(libre.itemCatalogoId).toEqual(expect.any(String));
      const enCatalogo = (await api.get(`/items-catalogo?rubroId=${r.id}`))
        .body;
      expect(enCatalogo).toEqual([
        expect.objectContaining({
          id: libre.itemCatalogoId,
          descripcion: 'Nicho en durlock',
        }),
      ]);

      const sinGuardar = await api.item(p.id, amb.id, {
        rubroId: r.id,
        descripcion: 'Solo acá',
        unidad: 'gl',
        cantidad: '1',
        costoMo: '1',
        precioMo: '2',
        costoMat: '0',
        precioMat: '0',
      });
      expect(sinGuardar.itemCatalogoId).toBeNull();
    });

    it('materiales a cargo del cliente: materiales en cero y leyenda (CA-6.3)', async () => {
      const cat = await api.itemCatalogo();
      const p = await api.crear();
      const amb = await api.ambiente(p.id);
      const i = await api.item(p.id, amb.id, {
        itemCatalogoId: cat.id,
        cantidad: '2',
        matACargoCliente: true,
      });
      expect(i).toMatchObject({
        matACargoCliente: true,
        costoMat: '0.00',
        precioMat: '0.00',
        precio: '300.00',
      });
    });

    it('subtotales por ambiente y por rubro, y total en vivo (CA-6.4, CA-6.5)', async () => {
      const pintura = await api.rubro();
      const elec = await api.rubro();
      const p = await api.crear();
      const bano = await api.ambiente(p.id, 'Baño');
      const cocina = await api.ambiente(p.id, 'Cocina');
      const libre = (rubroId: string, cantidad: string, precio: string) => ({
        rubroId,
        descripcion: 'x',
        unidad: 'un',
        cantidad,
        costoMo: '0',
        precioMo: precio,
        costoMat: '0',
        precioMat: '0',
      });
      await api.item(p.id, bano.id, libre(pintura.id, '10', '20'));
      await api.item(p.id, bano.id, libre(elec.id, '2', '100'));
      await api.item(p.id, cocina.id, libre(pintura.id, '5', '20'));

      const res = await api.get(`/presupuestos/${p.id}`);
      expect(res.body.totales.subtotal).toBe('500.00');
      expect(res.body.totales.porAmbiente).toEqual([
        expect.objectContaining({ id: bano.id, precio: '400.00' }),
        expect.objectContaining({ id: cocina.id, precio: '100.00' }),
      ]);
      expect(res.body.totales.porRubro).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ rubroId: pintura.id, precio: '300.00' }),
          expect.objectContaining({ rubroId: elec.id, precio: '200.00' }),
        ]),
      );
    });

    it('reordena ambientes e ítems, y mueve un ítem de ambiente (CA-6.4)', async () => {
      const cat = await api.itemCatalogo();
      const p = await api.crear();
      const a = await api.ambiente(p.id, 'A');
      const b = await api.ambiente(p.id, 'B');
      const i1 = await api.item(p.id, a.id, {
        itemCatalogoId: cat.id,
        cantidad: '1',
      });
      const i2 = await api.item(p.id, a.id, {
        itemCatalogoId: cat.id,
        cantidad: '2',
      });

      const res = await api.put(`/presupuestos/${p.id}/orden`, {
        ambientes: [
          { id: b.id, items: [i1.id] },
          { id: a.id, items: [i2.id] },
        ],
      });
      expect(res.status).toBe(200);
      expect(
        res.body.ambientes.map(
          (x: { nombre: string; items: { id: string }[] }) => [
            x.nombre,
            x.items.map((i) => i.id),
          ],
        ),
      ).toEqual([
        ['B', [i1.id]],
        ['A', [i2.id]],
      ]);
    });

    it('el orden tiene que incluir todos los ambientes e ítems del presupuesto', async () => {
      const p = await api.crear();
      const a = await api.ambiente(p.id, 'A');
      await api.ambiente(p.id, 'B');
      esProblema(
        await api.put(`/presupuestos/${p.id}/orden`, {
          ambientes: [{ id: a.id, items: [] }],
        }),
        400,
        'VALIDACION',
      );
    });

    it('borra ítems y ambientes de un borrador', async () => {
      const cat = await api.itemCatalogo();
      const p = await api.crear();
      const a = await api.ambiente(p.id);
      const i = await api.item(p.id, a.id, {
        itemCatalogoId: cat.id,
        cantidad: '1',
      });
      expect(
        (await api.del(`/presupuestos/${p.id}/items/${i.id}`)).status,
      ).toBe(204);
      expect(
        (await api.del(`/presupuestos/${p.id}/ambientes/${a.id}`)).status,
      ).toBe(204);
      expect((await api.get(`/presupuestos/${p.id}`)).body.ambientes).toEqual(
        [],
      );
    });

    it('un encargo no lleva ambientes ni ítems, y una obra no lleva partidas', async () => {
      const e = await api.crear({ tipo: 'ENCARGO' });
      esProblema(
        await api.post(`/presupuestos/${e.id}/ambientes`, { nombre: 'x' }),
        409,
        'TIPO_INCOMPATIBLE',
      );
      const o = await api.crear({ tipo: 'OBRA' });
      esProblema(
        await api.post(`/presupuestos/${o.id}/partidas`, {
          titulo: 'x',
          costo: '1',
          precio: '2',
        }),
        409,
        'TIPO_INCOMPATIBLE',
      );
    });

    it('las altas de ambientes e ítems son idempotentes con el id de la app', async () => {
      const cat = await api.itemCatalogo();
      const p = await api.crear();
      const ambId = crypto.randomUUID();
      const a1 = await api.post(`/presupuestos/${p.id}/ambientes`, {
        id: ambId,
        nombre: 'Baño',
      });
      const a2 = await api.post(`/presupuestos/${p.id}/ambientes`, {
        id: ambId,
        nombre: 'Baño',
      });
      expect([a1.status, a2.status]).toEqual([201, 200]);
      const itemId = crypto.randomUUID();
      const datos = { id: itemId, itemCatalogoId: cat.id, cantidad: '1' };
      const i1 = await api.post(
        `/presupuestos/${p.id}/ambientes/${ambId}/items`,
        datos,
      );
      const i2 = await api.post(
        `/presupuestos/${p.id}/ambientes/${ambId}/items`,
        datos,
      );
      expect([i1.status, i2.status]).toEqual([201, 200]);
      expect(
        (await api.get(`/presupuestos/${p.id}`)).body.ambientes[0].items,
      ).toHaveLength(1);
    });

    it('edición con actualizadoEn viejo: 409 para no pisar cambios de otro dispositivo', async () => {
      const p = await api.crear();
      await api.patch(`/presupuestos/${p.id}`, {
        objeto: 'Primero',
        actualizadoEn: p.actualizadoEn,
      });
      esProblema(
        await api.patch(`/presupuestos/${p.id}`, {
          objeto: 'Segundo',
          actualizadoEn: p.actualizadoEn,
        }),
        409,
        'PRESUPUESTO_MODIFICADO',
      );
    });
  });

  describe('partidas de encargo (RF-7)', () => {
    it('cada partida tiene número, título, viñetas, Incluye / No incluye, costo y precio global (CA-7.1)', async () => {
      const p = await api.crear({ tipo: 'ENCARGO' });
      const a = await api.partida(p.id, {
        titulo: 'Provisión de muebles para cocina',
      });
      const b = await api.partida(p.id, {
        titulo: 'Traslado e instalación',
        costo: '100',
        precio: '250.50',
      });
      expect(a).toMatchObject({
        numero: 1,
        titulo: 'Provisión de muebles para cocina',
        vinietas: ['Melamina blanca 18 mm'],
        incluye: ['Herrajes'],
        noIncluye: ['Mesada'],
        costo: '700.00',
        precio: '1000.00',
        estado: 'PENDIENTE',
      });
      expect(b.numero).toBe(2);
      const res = await api.get(`/presupuestos/${p.id}`);
      expect(res.body.totales).toMatchObject({
        subtotal: '1250.50',
        total: '1250.50',
      });
    });

    it('en dólares, el total sale en USD (CA-7.1)', async () => {
      const p = await api.crear({ tipo: 'ENCARGO', moneda: 'USD' });
      await api.partida(p.id, { precio: '1500.50', costo: '900' });
      const res = await api.get(`/presupuestos/${p.id}`);
      expect(res.body).toMatchObject({
        moneda: 'USD',
        totales: { total: '1500.50' },
      });
    });

    it('al borrar una partida se renumeran las siguientes', async () => {
      const p = await api.crear({ tipo: 'ENCARGO' });
      const a = await api.partida(p.id, { titulo: 'A' });
      await api.partida(p.id, { titulo: 'B' });
      expect(
        (await api.del(`/presupuestos/${p.id}/partidas/${a.id}`)).status,
      ).toBe(204);
      const res = await api.get(`/presupuestos/${p.id}`);
      expect(
        res.body.partidas.map((x: { numero: number; titulo: string }) => [
          x.numero,
          x.titulo,
        ]),
      ).toEqual([[1, 'B']]);
    });

    it('imprevistos opcionales en encargos (MVP §16.1)', async () => {
      const p = await api.crear({ tipo: 'ENCARGO' });
      await api.partida(p.id, { precio: '1000' });
      const res = await api.patch(`/presupuestos/${p.id}`, {
        pctImprevistos: '5',
      });
      expect(res.body.totales).toMatchObject({
        subtotal: '1000.00',
        imprevistos: '50.00',
        total: '1050.00',
      });
    });
  });

  describe('un presupuesto enviado no se edita (CA-12.3)', () => {
    it.each([
      [
        'PATCH del presupuesto',
        (api: ReturnType<typeof apiPresupuestos>, id: string) =>
          api.patch(`/presupuestos/${id}`, { objeto: 'x' }),
      ],
      [
        'nuevo ambiente',
        (api: ReturnType<typeof apiPresupuestos>, id: string) =>
          api.post(`/presupuestos/${id}/ambientes`, { nombre: 'x' }),
      ],
      [
        'plan de cuotas',
        (api: ReturnType<typeof apiPresupuestos>, id: string) =>
          api.planSimple(id),
      ],
      [
        'cláusulas',
        (api: ReturnType<typeof apiPresupuestos>, id: string) =>
          api.put(`/presupuestos/${id}/clausulas`, { clausulas: [] }),
      ],
    ])('%s → 409 PRESUPUESTO_NO_EDITABLE', async (_, accion) => {
      const p = await api.obraLista();
      await api.enviar(p.id);
      esProblema(await accion(api, p.id), 409, 'PRESUPUESTO_NO_EDITABLE');
    });

    it('editar un ítem de un enviado → 409', async () => {
      const p = await api.obraLista();
      const item = (await api.get(`/presupuestos/${p.id}`)).body.ambientes[0]
        .items[0];
      await api.enviar(p.id);
      esProblema(
        await api.patch(`/presupuestos/${p.id}/items/${item.id}`, {
          cantidad: '99',
        }),
        409,
        'PRESUPUESTO_NO_EDITABLE',
      );
    });
  });
});
