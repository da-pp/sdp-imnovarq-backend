// Spec 014, T008: el presupuesto ENCARGO con proveedor y plazo (CA-1.1, H2,
// H3, plan §6.3 y §12). El PATCH carga el proveedor (activo, solo en un
// encargo) y el plazo fijo (`fecha_entrega`, no pasado) o relativo
// (`dias_entrega`), nunca los dos; la versión nueva, la regeneración y el
// duplicado copian el proveedor y el plazo.
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { crearCliente } from './apoyo/datos.js';
import { apiEncargos } from './apoyo/encargos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Encargos: proveedor y plazo en el presupuesto (CA-1.1, H2, H3)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiEncargos>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiEncargos(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  /** Presupuesto en Borrador por la API, sin proveedor. */
  const borrador = async (tipo: 'ENCARGO' | 'OBRA' = 'ENCARGO') => {
    const r = await api.post(
      '/presupuestos',
      {
        clienteId: (await crearCliente(ctx)).id,
        tipo,
        moneda: tipo === 'ENCARGO' ? 'USD' : 'ARS',
        objeto: 'Placard a medida',
        direccion: 'Av. Córdoba 1234, CABA',
        origen: { tipo: 'BLANCO' },
      },
      arq,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as { id: string };
  };

  const editar = (id: string, cuerpo: object) =>
    api.patch(`/presupuestos/${id}`, cuerpo, arq);

  const fila = (id: string) =>
    ctx.prisma.presupuesto.findUniqueOrThrow({ where: { id } });

  it('PATCH carga el proveedor activo y la Arquitecta lo ve; null lo quita; inactivo 422; inexistente 404; en una obra 400 (H2)', async () => {
    const p = await borrador();
    const prov = await api.proveedor();
    const r = await editar(p.id, { proveedorId: prov.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.proveedor).toEqual({ id: prov.id, nombre: prov.nombre });
    expect((await fila(p.id)).proveedorId).toBe(prov.id);

    const quitado = await editar(p.id, { proveedorId: null });
    expect(quitado.status, JSON.stringify(quitado.body)).toBe(200);
    expect(quitado.body.proveedor).toBeNull();

    const inactivo = await api.proveedorEnBase();
    await ctx.prisma.proveedor.update({
      where: { id: inactivo.id },
      data: { estado: 'INACTIVO' },
    });
    esProblema(
      await editar(p.id, { proveedorId: inactivo.id }),
      422,
      'PROVEEDOR_INACTIVO',
    );
    expect((await editar(p.id, { proveedorId: randomUUID() })).status).toBe(
      404,
    );
    const obra = await borrador('OBRA');
    esProblema(
      await editar(obra.id, { proveedorId: prov.id }),
      400,
      'VALIDACION',
    );
  });

  it('plazo: fijo o en días, nunca los dos en el mismo pedido (400); una fecha fija pasada 400; cargar uno borra el otro (H3)', async () => {
    const p = await borrador();
    esProblema(
      await editar(p.id, {
        variables: { dias_entrega: 30, fecha_entrega: api.hoy(30) },
      }),
      400,
      'VALIDACION',
    );
    esProblema(
      await editar(p.id, { variables: { fecha_entrega: api.hoy(-1) } }),
      400,
      'VALIDACION',
    );
    esProblema(
      await editar(p.id, { variables: { fecha_entrega: '15/03/2027' } }),
      400,
      'VALIDACION',
    );

    const dias = await editar(p.id, { variables: { dias_entrega: 30 } });
    expect(dias.status, JSON.stringify(dias.body)).toBe(200);
    expect(dias.body.variables).toMatchObject({ dias_entrega: 30 });

    const fecha = api.hoy(45);
    const fijo = await editar(p.id, { variables: { fecha_entrega: fecha } });
    expect(fijo.status, JSON.stringify(fijo.body)).toBe(200);
    expect(fijo.body.variables).toMatchObject({
      fecha_entrega: fecha,
      dias_entrega: null,
    });
    // Hoy vale como plazo fijo.
    expect(
      (await editar(p.id, { variables: { fecha_entrega: api.hoy() } })).status,
    ).toBe(200);

    const otraVez = await editar(p.id, { variables: { dias_entrega: 20 } });
    expect(otraVez.body.variables).toMatchObject({
      dias_entrega: 20,
      fecha_entrega: null,
    });
  });

  it('la versión nueva copia el proveedor y el plazo (plan §6.3)', async () => {
    const prov = await api.proveedorEnBase();
    const p = await api.presupuestoEncargo((await crearCliente(ctx)).id, {
      proveedorId: prov.id,
      plazo: { fecha: '2027-03-15' },
    });
    await api.cobros.enviar(p.id);
    const r = await api.post(`/presupuestos/${p.id}/nueva-version`, {}, arq);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.proveedor).toEqual({ id: prov.id, nombre: prov.nombre });
    expect(r.body.variables).toMatchObject({ fecha_entrega: '2027-03-15' });
    const nueva = await fila(r.body.id);
    expect(nueva.proveedorId).toBe(prov.id);
    expect(nueva.variables).toMatchObject({ fecha_entrega: '2027-03-15' });
  });

  it('la regeneración de un vencido copia el proveedor (aunque ya esté inactivo) y el plazo (plan §6.3)', async () => {
    const prov = await api.proveedorEnBase();
    const p = await api.presupuestoEncargo((await crearCliente(ctx)).id, {
      proveedorId: prov.id,
      plazo: { dias: 25 },
    });
    await api.cobros.enviar(p.id);
    await ctx.prisma.presupuesto.update({
      where: { id: p.id },
      data: { estado: 'VENCIDO' },
    });
    await ctx.prisma.proveedor.update({
      where: { id: prov.id },
      data: { estado: 'INACTIVO' },
    });
    const r = await api.post(`/presupuestos/${p.id}/regenerar`, {}, arq);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({
      estado: 'BORRADOR',
      version: 2,
      proveedor: { id: prov.id },
      variables: expect.objectContaining({ dias_entrega: 25 }),
    });
    expect((await fila(r.body.id)).proveedorId).toBe(prov.id);
  });

  it('el duplicado copia el plazo y el proveedor si sigue activo; si está inactivo, queda sin proveedor (H14)', async () => {
    const activo = await api.proveedorEnBase();
    const a = await api.presupuestoEncargo((await crearCliente(ctx)).id, {
      proveedorId: activo.id,
      plazo: { dias: 15 },
    });
    const dup = await api.post(`/presupuestos/${a.id}/duplicar`, {}, arq);
    expect(dup.status, JSON.stringify(dup.body)).toBe(201);
    expect(dup.body.proveedor).toEqual({
      id: activo.id,
      nombre: activo.nombre,
    });
    expect(dup.body.variables).toMatchObject({ dias_entrega: 15 });

    const inactivo = await api.proveedorEnBase();
    const b = await api.presupuestoEncargo((await crearCliente(ctx)).id, {
      proveedorId: inactivo.id,
    });
    await ctx.prisma.proveedor.update({
      where: { id: inactivo.id },
      data: { estado: 'INACTIVO' },
    });
    const dup2 = await api.post(`/presupuestos/${b.id}/duplicar`, {}, arq);
    expect(dup2.status, JSON.stringify(dup2.body)).toBe(201);
    expect(dup2.body.proveedor).toBeNull();
  });
});
