// T007 (spec 003, RF-2): aumento masivo por rubro con vista previa, registro
// del aumento, borradores afectados ofrecidos y enviados o aceptados intactos.
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiPresupuestos } from './apoyo/presupuestos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Aumento masivo (RF-2)', () => {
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

  /** Rubro propio con dos ítems, para que otros tests no se crucen. */
  async function rubroConItems() {
    const r = await api.rubro();
    const a = await api.itemCatalogo({
      rubroId: r.id,
      descripcion: 'Ítem A',
      costoMo: '100.00',
      precioMo: '200.00',
      costoMat: '10.00',
      precioMat: '20.00',
    });
    const b = await api.itemCatalogo({
      rubroId: r.id,
      descripcion: 'Ítem B',
      costoMo: '33.33',
      precioMo: '66.66',
      costoMat: '0',
      precioMat: '0',
    });
    return { rubro: r, a, b };
  }

  /** Presupuesto en borrador con el ítem `itemCatalogoId`. */
  async function borradorCon(itemCatalogoId: string) {
    const p = await api.crear();
    const amb = await api.ambiente(p.id);
    await api.item(p.id, amb.id, { itemCatalogoId, cantidad: '1' });
    return p;
  }

  it('la vista previa muestra cuántos ítems cambian y ejemplos antes → después, sin aplicar nada (CA-2.2)', async () => {
    const { rubro, a } = await rubroConItems();
    const res = await api.post('/aumentos-masivos/vista-previa', {
      rubroIds: [rubro.id],
      porcentaje: '10',
      campos: ['precioMo', 'precioMat'],
    });
    expect(res.status).toBe(200);
    expect(res.body.itemsAfectados).toBe(2);
    expect(res.body.ejemplos).toEqual(
      expect.arrayContaining([
        {
          itemId: a.id,
          descripcion: 'Ítem A',
          campo: 'precioMo',
          antes: '200.00',
          despues: '220.00',
        },
        {
          itemId: a.id,
          descripcion: 'Ítem A',
          campo: 'precioMat',
          antes: '20.00',
          despues: '22.00',
        },
      ]),
    );
    const sinCambios = await api.get(`/items-catalogo?rubroId=${rubro.id}`);
    expect(
      sinCambios.body.find((x: { id: string }) => x.id === a.id).precioMo,
    ).toBe('200.00');
  });

  it('aplica el aumento solo a los campos y rubros elegidos, redondeando al centavo (CA-2.1, CA-2.3)', async () => {
    const { rubro, a, b } = await rubroConItems();
    const otro = await rubroConItems();
    const res = await api.post('/aumentos-masivos', {
      rubroIds: [rubro.id],
      porcentaje: '7.5',
      campos: ['costoMo', 'precioMo'],
    });
    expect(res.status).toBe(201);
    expect(res.body.itemsAfectados).toBe(2);

    const items = (await api.get(`/items-catalogo?rubroId=${rubro.id}`)).body;
    const de = (id: string) => items.find((x: { id: string }) => x.id === id);
    expect(de(a.id)).toMatchObject({
      costoMo: '107.50',
      precioMo: '215.00',
      costoMat: '10.00',
      precioMat: '20.00',
    });
    // 33,33 × 1,075 = 35,82975 → 35,83; 66,66 × 1,075 = 71,6595 → 71,66
    expect(de(b.id)).toMatchObject({ costoMo: '35.83', precioMo: '71.66' });

    const intacto = (await api.get(`/items-catalogo?rubroId=${otro.rubro.id}`))
      .body;
    expect(
      intacto.find((x: { id: string }) => x.id === otro.a.id).precioMo,
    ).toBe('200.00');

    const registro = await ctx.prisma.aumentoMasivo.findUniqueOrThrow({
      where: { id: res.body.id },
    });
    expect(registro).toMatchObject({
      rubroIds: [rubro.id],
      campos: ['costoMo', 'precioMo'],
      usuarioId: arq.usuarioId,
    });
    expect(registro.porcentaje.toString()).toBe('7.5');
  });

  it('ofrece los borradores afectados y no toca enviados ni aceptados (CA-2.4)', async () => {
    const { rubro, a } = await rubroConItems();
    const borrador = await borradorCon(a.id);
    const enviado = await borradorCon(a.id);
    await api.planSimple(enviado.id);
    await api.enviar(enviado.id);
    const sinEseItem = await api.crear();

    const res = await api.post('/aumentos-masivos', {
      rubroIds: [rubro.id],
      porcentaje: '10',
      campos: ['precioMo'],
    });
    const ofrecidos = res.body.borradoresAfectados.map(
      (x: { id: string }) => x.id,
    );
    expect(ofrecidos).toContain(borrador.id);
    expect(ofrecidos).not.toContain(enviado.id);
    expect(ofrecidos).not.toContain(sinEseItem.id);
    expect(
      res.body.borradoresAfectados.find(
        (x: { id: string }) => x.id === borrador.id,
      ),
    ).toMatchObject({
      numero: borrador.numero,
      version: 1,
    });

    // Hasta elegirlo, el borrador conserva el precio copiado.
    const antes = await api.get(`/presupuestos/${borrador.id}`);
    expect(antes.body.ambientes[0].items[0].precioMo).toBe('200.00');

    const act = await api.post('/presupuestos/actualizar-precios', {
      ids: [borrador.id],
    });
    expect(act.status).toBe(200);
    expect(act.body.actualizados).toEqual([borrador.id]);
    const despues = await api.get(`/presupuestos/${borrador.id}`);
    expect(despues.body.ambientes[0].items[0].precioMo).toBe('220.00');

    const enviadoDespues = await api.get(`/presupuestos/${enviado.id}`);
    expect(enviadoDespues.body.ambientes[0].items[0].precioMo).toBe('200.00');
  });

  it('actualizar precios de un presupuesto enviado es un 409', async () => {
    const { a } = await rubroConItems();
    const enviado = await borradorCon(a.id);
    await api.planSimple(enviado.id);
    await api.enviar(enviado.id);
    esProblema(
      await api.post('/presupuestos/actualizar-precios', { ids: [enviado.id] }),
      409,
      'PRESUPUESTO_NO_EDITABLE',
    );
  });

  it('actualizar precios respeta los ítems libres y los ajustes que no vienen del catálogo', async () => {
    const { rubro, a } = await rubroConItems();
    const p = await api.crear();
    const amb = await api.ambiente(p.id);
    await api.item(p.id, amb.id, { itemCatalogoId: a.id, cantidad: '3' });
    await api.item(p.id, amb.id, {
      rubroId: rubro.id,
      descripcion: 'Libre',
      unidad: 'gl',
      cantidad: '1',
      costoMo: '5',
      precioMo: '9',
      costoMat: '0',
      precioMat: '0',
    });
    await api.post('/aumentos-masivos', {
      rubroIds: [rubro.id],
      porcentaje: '50',
      campos: ['precioMo'],
    });
    await api.post('/presupuestos/actualizar-precios', { ids: [p.id] });
    const items = (await api.get(`/presupuestos/${p.id}`)).body.ambientes[0]
      .items;
    expect(items[0]).toMatchObject({ precioMo: '300.00', cantidad: '3.000' });
    expect(items[1]).toMatchObject({ descripcion: 'Libre', precioMo: '9.00' });
  });

  it.each([
    [{ porcentaje: '0' }, 'porcentaje en cero'],
    [{ porcentaje: '-10' }, 'rebaja negativa'],
    [{ rubroIds: [] }, 'sin rubros'],
    [{ campos: [] }, 'sin campos'],
    [{ campos: ['margen'] }, 'campo inexistente'],
  ] as [Record<string, unknown>, string][])(
    'rechaza %j (%s)',
    async (cambio) => {
      const { rubro } = await rubroConItems();
      const res = await api.post('/aumentos-masivos/vista-previa', {
        rubroIds: [rubro.id],
        porcentaje: '10',
        campos: ['precioMo'],
        ...cambio,
      });
      esProblema(res, 400, 'VALIDACION');
    },
  );

  it('queda en la auditoría', async () => {
    const { rubro } = await rubroConItems();
    const res = await api.post('/aumentos-masivos', {
      rubroIds: [rubro.id],
      porcentaje: '5',
      campos: ['precioMo'],
    });
    const registro = await ctx.prisma.registroAuditoria.findFirst({
      where: { accion: 'AUMENTO_MASIVO_APLICADO', entidadId: res.body.id },
    });
    expect(registro?.usuarioId).toBe(arq.usuarioId);
  });
});
