// T008 (spec 003): plantillas por tipo (RF-3) y biblioteca de cláusulas con
// variables (RF-4). Variables: {N} (días de vigencia), {plan}, {dias_entrega}
// y {meses_garantia}; las dos últimas las carga la Arquitecta por presupuesto.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiPresupuestos } from './apoyo/presupuestos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Plantillas y cláusulas (RF-3, RF-4)', () => {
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

  async function clausula(titulo: string, texto: string, orden = 50) {
    const res = await api.post('/clausulas', { titulo, texto, orden });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string };
  }

  describe('biblioteca de cláusulas (CA-4.1)', () => {
    it('crea, lista en orden y edita una cláusula', async () => {
      const c = await clausula(
        'Garantía',
        'Garantía: {meses_garantia} meses.',
        3,
      );
      const lista = await api.get('/clausulas');
      expect(lista.status).toBe(200);
      const ordenes = lista.body.map((x: { orden: number }) => x.orden);
      expect(ordenes).toEqual([...ordenes].sort((a, b) => a - b));
      const res = await api.patch(`/clausulas/${c.id}`, {
        texto: 'Garantía extendida: {meses_garantia} meses.',
      });
      expect(res.status).toBe(200);
      expect(res.body.texto).toBe(
        'Garantía extendida: {meses_garantia} meses.',
      );
      const auditada = await ctx.prisma.registroAuditoria.findFirst({
        where: { accion: 'CLAUSULA_EDITADA', entidadId: c.id },
      });
      expect(auditada).not.toBeNull();
    });

    it('rechaza variables que no existen', async () => {
      const res = await api.post('/clausulas', {
        titulo: 'X',
        texto: 'Válido por {dias} días.',
        orden: 1,
      });
      esProblema(res, 400, 'VARIABLE_DESCONOCIDA');
      expect(res.body.detail ?? JSON.stringify(res.body)).toMatch(/dias/);
    });
  });

  describe('cláusulas en el presupuesto (CA-4.3)', () => {
    it('reemplaza las variables con los datos del presupuesto', async () => {
      const validez = await clausula(
        'Validez',
        'Validez: {N} días o a convenir.',
      );
      const entrega = await clausula(
        'Entrega',
        'Entrega: {dias_entrega} días después del anticipo.',
      );
      const pago = await clausula('Pago', 'Forma de pago: {plan}.');
      const plantilla = await api.post('/plantillas', {
        nombre: 'Con variables',
        tipo: 'ENCARGO',
        ambientes: [],
        clausulaIds: [validez.id, entrega.id, pago.id],
        planTipo: [
          { numero: 1, porcentaje: '70', disparadorTipo: 'AL_ACEPTAR' },
          {
            numero: 2,
            porcentaje: '30',
            disparadorTipo: 'HITO_EVENTO',
            disparadorValor: { hito: 'Contra entrega' },
          },
        ],
      });
      expect(plantilla.status).toBe(201);
      const p = await api.crear({
        tipo: 'ENCARGO',
        origen: { tipo: 'PLANTILLA', plantillaId: plantilla.body.id },
      });
      expect(p.clausulas.map((c: { titulo: string }) => c.titulo)).toEqual([
        'Validez',
        'Entrega',
        'Pago',
      ]);
      expect(p.clausulas[0].textoFinal).toBe('Validez: 7 días o a convenir.');
      // Sin valor, la variable queda a la vista para completarla.
      expect(p.clausulas[1].textoFinal).toBe(
        'Entrega: {dias_entrega} días después del anticipo.',
      );
      expect(p.clausulas[2].textoFinal).toMatch(
        /70 %.*al aceptar.*30 %.*contra entrega/i,
      );

      const con = await api.patch(`/presupuestos/${p.id}`, {
        variables: { dias_entrega: '25' },
      });
      expect(con.status).toBe(200);
      expect(con.body.clausulas[1].textoFinal).toBe(
        'Entrega: 25 días después del anticipo.',
      );
    });

    it('no se puede enviar con variables sin valor', async () => {
      const garantia = await clausula(
        'Garantía',
        'Garantía: {meses_garantia} meses.',
      );
      const p = await api.obraLista();
      expect(
        (
          await api.put(`/presupuestos/${p.id}/clausulas`, {
            clausulas: [{ clausulaId: garantia.id }],
          })
        ).status,
      ).toBe(200);
      const res = await api.post(`/presupuestos/${p.id}/enviar`);
      esProblema(res, 409, 'VARIABLES_SIN_VALOR');
      expect(JSON.stringify(res.body)).toContain('meses_garantia');
    });

    it('agregar, quitar, reordenar y editar en el presupuesto no toca la biblioteca', async () => {
      const a = await clausula('A', 'Texto A');
      const b = await clausula('B', 'Texto B');
      const p = await api.crear();
      const res = await api.put(`/presupuestos/${p.id}/clausulas`, {
        clausulas: [
          { clausulaId: b.id, texto: 'Texto B editado para este cliente' },
          { titulo: 'Propia', texto: 'Solo para este presupuesto' },
          { clausulaId: a.id },
        ],
      });
      expect(res.status).toBe(200);
      expect(
        res.body.clausulas.map((c: { titulo: string; texto: string }) => [
          c.titulo,
          c.texto,
        ]),
      ).toEqual([
        ['B', 'Texto B editado para este cliente'],
        ['Propia', 'Solo para este presupuesto'],
        ['A', 'Texto A'],
      ]);
      const biblioteca = (await api.get('/clausulas')).body;
      expect(biblioteca.find((c: { id: string }) => c.id === b.id).texto).toBe(
        'Texto B',
      );
      expect(biblioteca.map((c: { titulo: string }) => c.titulo)).not.toContain(
        'Propia',
      );
    });

    it('editar la biblioteca después no cambia los presupuestos que ya la usaron', async () => {
      const c = await clausula('Fija', 'Versión 1');
      const p = await api.crear();
      await api.put(`/presupuestos/${p.id}/clausulas`, {
        clausulas: [{ clausulaId: c.id }],
      });
      await api.patch(`/clausulas/${c.id}`, { texto: 'Versión 2' });
      const ahora = await api.get(`/presupuestos/${p.id}`);
      expect(ahora.body.clausulas[0].texto).toBe('Versión 1');
    });
  });

  describe('plantillas (RF-3)', () => {
    it('al usar una plantilla los precios salen del catálogo vigente (CA-3.2)', async () => {
      const r = await api.rubro();
      const item = await api.itemCatalogo({
        rubroId: r.id,
        precioMo: '100.00',
        precioMat: '0',
        costoMat: '0',
      });
      const plantilla = await api.post('/plantillas', {
        nombre: 'Baño completo',
        tipo: 'OBRA',
        ambientes: [
          {
            nombre: 'Baño',
            items: [{ itemCatalogoId: item.id, cantidad: '4' }],
          },
        ],
        clausulaIds: [],
        planTipo: [
          { numero: 1, porcentaje: '100', disparadorTipo: 'AL_ACEPTAR' },
        ],
      });
      expect(plantilla.status).toBe(201);

      await api.patch(`/items-catalogo/${item.id}`, { precioMo: '130.00' });

      const p = await api.crear({
        origen: { tipo: 'PLANTILLA', plantillaId: plantilla.body.id },
      });
      expect(p.ambientes).toHaveLength(1);
      expect(p.ambientes[0]).toMatchObject({ nombre: 'Baño' });
      expect(p.ambientes[0].items[0]).toMatchObject({
        itemCatalogoId: item.id,
        cantidad: '4.000',
        precioMo: '130.00',
      });
      expect(p.cuotas).toEqual([
        expect.objectContaining({
          numero: 1,
          porcentaje: '100.0000',
          disparadorTipo: 'AL_ACEPTAR',
        }),
      ]);
      expect(p.totales.total).toBe('520.00');
    });

    it('una plantilla de obra no sirve para un encargo', async () => {
      const plantilla = await api.post('/plantillas', {
        nombre: 'Obra',
        tipo: 'OBRA',
        ambientes: [],
        clausulaIds: [],
      });
      const res = await api.post('/presupuestos', {
        clienteId: (await api.crear()).clienteId,
        tipo: 'ENCARGO',
        objeto: 'x',
        direccion: 'y',
        origen: { tipo: 'PLANTILLA', plantillaId: plantilla.body.id },
      });
      esProblema(res, 409, 'PLANTILLA_INCOMPATIBLE');
    });

    it('guarda un presupuesto como plantilla (CA-3.1)', async () => {
      const r = await api.rubro();
      const item = await api.itemCatalogo({ rubroId: r.id });
      const p = await api.crear();
      const amb = await api.ambiente(p.id, 'Cocina');
      await api.item(p.id, amb.id, { itemCatalogoId: item.id, cantidad: '6' });
      await api.planSimple(p.id);

      const res = await api.post(
        `/presupuestos/${p.id}/guardar-como-plantilla`,
        { nombre: 'Cocina estándar' },
      );
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        nombre: 'Cocina estándar',
        tipo: 'OBRA',
      });

      const otro = await api.crear({
        origen: { tipo: 'PLANTILLA', plantillaId: res.body.id },
      });
      expect(otro.ambientes[0]).toMatchObject({ nombre: 'Cocina' });
      expect(otro.ambientes[0].items[0]).toMatchObject({
        itemCatalogoId: item.id,
        cantidad: '6.000',
      });
      expect(
        await ctx.prisma.registroAuditoria.count({
          where: { accion: 'PLANTILLA_CREADA', entidadId: res.body.id },
        }),
      ).toBe(1);
    });

    it('una plantilla con un ítem que después se inactivó lo omite y lo avisa', async () => {
      const r = await api.rubro();
      const activo = await api.itemCatalogo({
        rubroId: r.id,
        descripcion: 'Sigue',
      });
      const inactivo = await api.itemCatalogo({
        rubroId: r.id,
        descripcion: 'Discontinuado',
      });
      const plantilla = await api.post('/plantillas', {
        nombre: 'Con discontinuado',
        tipo: 'OBRA',
        ambientes: [
          {
            nombre: 'Living',
            items: [
              { itemCatalogoId: activo.id, cantidad: '1' },
              { itemCatalogoId: inactivo.id, cantidad: '1' },
            ],
          },
        ],
        clausulaIds: [],
      });
      await api.post(`/items-catalogo/${inactivo.id}/inactivar`);
      const p = await api.crear({
        origen: { tipo: 'PLANTILLA', plantillaId: plantilla.body.id },
      });
      expect(
        p.ambientes[0].items.map((i: { descripcion: string }) => i.descripcion),
      ).toEqual(['Sigue']);
      expect(p.avisos).toEqual([
        expect.objectContaining({
          codigo: 'ITEM_INACTIVO_OMITIDO',
          itemCatalogoId: inactivo.id,
        }),
      ]);
    });
  });
});
