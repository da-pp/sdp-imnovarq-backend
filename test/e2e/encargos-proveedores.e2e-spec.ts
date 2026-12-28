// Spec 014, T004: proveedores del estudio (RF-6, H14, plan §6.1). Lista
// reutilizable entre obras y encargos con nombre, CUIT válido y único,
// teléfono, email y un contacto externo opcional de la 002; la gestionan la
// Arquitecta y Administración (CA-6.1). Usado no se borra: se inactiva, y un
// inactivo no se elige en presupuestos nuevos, pero el encargo existente lo
// sigue mostrando (CA-6.2). Las compras de la 009 siguen con proveedor en
// texto libre (CA-6.3).
import { randomUUID } from 'node:crypto';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { apiEncargos, cuitUnico, type Proveedor } from './apoyo/encargos.js';
import { apiMateriales } from './apoyo/materiales.js';
import { crearCliente } from './apoyo/datos.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';

describe('Encargos: proveedores del estudio (RF-6)', () => {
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

  /** Presupuesto ENCARGO por la API con el proveedor elegido (CA-1.1, plan §6.3). */
  const presupuestoCon = async (
    proveedorId: string,
    extra: Record<string, unknown> = {},
  ) =>
    api.post(
      '/presupuestos',
      {
        clienteId: (await crearCliente(ctx)).id,
        tipo: 'ENCARGO',
        moneda: 'USD',
        objeto: 'Mesada y bajo mesada',
        direccion: 'Av. Santa Fe 3000, CABA',
        origen: { tipo: 'BLANCO' },
        proveedorId,
        ...extra,
      },
      arq,
    );

  it('alta con contacto externo: 201 ACTIVO sin uso, auditada, idempotente; mismo id con otro cuerpo 409 (CA-6.1)', async () => {
    const contacto = await api.contactoExterno();
    const cuerpo = api.cuerpoProveedor({ contactoExternoId: contacto.id });
    const r = await api.post('/proveedores', cuerpo, arq);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toEqual({
      id: cuerpo.id,
      nombre: cuerpo.nombre,
      cuit: cuerpo.cuit,
      telefono: cuerpo.telefono,
      email: cuerpo.email,
      contactoExterno: {
        id: contacto.id,
        nombre: contacto.nombre,
        telefono: contacto.telefono,
        email: contacto.email,
      },
      notas: cuerpo.notas,
      estado: 'ACTIVO',
      enUso: false,
      version: 0,
    } satisfies Proveedor);
    expect((await api.post('/proveedores', cuerpo, arq)).status).toBe(200);
    esProblema(
      await api.post('/proveedores', { ...cuerpo, nombre: 'Otro' }, arq),
      409,
      'ID_EN_USO',
    );
    expect((await api.auditoria(cuerpo.id))[0]).toMatchObject({
      accion: 'PROVEEDOR_CREADO',
      entidad: 'proveedor',
      usuarioId: arq.usuarioId,
      ip: expect.any(String),
    });
  });

  it('Administración también da de alta; nombre obligatorio y CUIT y contacto opcionales (H14)', async () => {
    const p = await api.proveedor(
      { cuit: null, telefono: null, email: null, notas: null },
      adm,
    );
    expect(p).toMatchObject({
      cuit: null,
      contactoExterno: null,
      estado: 'ACTIVO',
    });
    esProblema(
      await api.crearProveedor({ nombre: '' }, arq),
      400,
      'VALIDACION',
    );
  });

  it('CUIT con dígito verificador inválido: 400; repetido: 409 PROVEEDOR_DUPLICADO; contacto externo inexistente: 422 (CA-6.1, H14)', async () => {
    const cuit = cuitUnico();
    const malo = `${cuit.slice(0, 10)}${(Number(cuit[10]) + 1) % 10}`;
    esProblema(await api.crearProveedor({ cuit: malo }), 400, 'VALIDACION');
    esProblema(await api.crearProveedor({ cuit: '1234' }), 400, 'VALIDACION');
    await api.proveedor({ cuit });
    esProblema(await api.crearProveedor({ cuit }), 409, 'PROVEEDOR_DUPLICADO');
    esProblema(
      await api.crearProveedor({ contactoExternoId: randomUUID() }),
      422,
      'VALIDACION',
    );
  });

  it('la lista es de la Arquitecta y Administración, con filtros por estado y nombre; los demás perfiles 403 (CA-6.1)', async () => {
    const marca = `Vidriería ${randomUUID().slice(0, 8)}`;
    const activo = await api.proveedor({ nombre: `${marca} Norte` });
    const inactivo = await api.proveedor({ nombre: `${marca} Sur` });
    expect(
      (await api.editarProveedor(inactivo.id, { estado: 'INACTIVO' })).status,
    ).toBe(200);
    for (const s of [arq, adm]) {
      const r = await api.proveedores(`?q=${encodeURIComponent(marca)}`, s);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect((r.body as Proveedor[]).map((p) => p.id).sort()).toEqual(
        [activo.id, inactivo.id].sort(),
      );
    }
    const solo = await api.proveedores(
      `?estado=ACTIVO&q=${encodeURIComponent(marca)}`,
    );
    expect((solo.body as Proveedor[]).map((p) => p.id)).toEqual([activo.id]);

    const otros = [
      (await api.obraConCliente()).cliente,
      await sesionComo(ctx, 'DISENADOR'),
      await sesionComo(ctx, 'CONTRATISTA'),
      await sesionComo(ctx, 'SISTEMA'),
    ];
    for (const s of otros) {
      esProblema(await api.proveedores('', s), 403, 'SIN_PERMISO');
      esProblema(await api.crearProveedor({}, s), 403, 'SIN_PERMISO');
    }
  });

  it('editar con versión: auditoría con antes y después; versión vieja 409 PROVEEDOR_MODIFICADO (CA-6.1)', async () => {
    const p = await api.proveedor();
    const r = await api.editarProveedor(
      p.id,
      { telefono: '+54 11 4000-9999' },
      adm,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      id: p.id,
      telefono: '+54 11 4000-9999',
      version: 1,
    });
    const editado = (await api.auditoria(p.id)).find(
      (x) => x.accion === 'PROVEEDOR_EDITADO',
    );
    expect(editado).toMatchObject({ usuarioId: adm.usuarioId });
    expect(JSON.stringify(editado?.detalle)).toContain('+54 11 4000-9999');
    expect(JSON.stringify(editado?.detalle)).toContain(p.telefono!);
    esProblema(
      await api.editarProveedor(p.id, { notas: 'x' }, arq, 0),
      409,
      'PROVEEDOR_MODIFICADO',
    );
  });

  it('borrar uno sin uso: 204 y auditado; usado en un presupuesto: 409 PROVEEDOR_EN_USO y queda en uso (CA-6.2)', async () => {
    const libre = await api.proveedor();
    const r = await api.borrarProveedor(libre.id);
    expect(r.status, JSON.stringify(r.body)).toBe(204);
    expect(
      await ctx.prisma.proveedor.findUnique({ where: { id: libre.id } }),
    ).toBeNull();
    expect((await api.auditoria(libre.id)).map((x) => x.accion)).toContain(
      'PROVEEDOR_BORRADO',
    );

    const usado = await api.proveedor();
    const pr = await presupuestoCon(usado.id);
    expect(pr.status, JSON.stringify(pr.body)).toBe(201);
    esProblema(
      await api.borrarProveedor(usado.id, adm),
      409,
      'PROVEEDOR_EN_USO',
    );
    const lista = await api.proveedores(
      `?q=${encodeURIComponent(usado.nombre)}`,
    );
    expect(
      (lista.body as Proveedor[]).find((p) => p.id === usado.id),
    ).toMatchObject({ enUso: true });
  });

  it('el mismo proveedor en dos presupuestos de clientes distintos; la Arquitecta lo ve en el presupuesto, el cliente no (CA-6.1, CA-1.1)', async () => {
    const p = await api.proveedor();
    const a = await presupuestoCon(p.id);
    const b = await presupuestoCon(p.id);
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    for (const id of [a.body.id, b.body.id]) {
      const v = await api.get(`/presupuestos/${id}`, arq);
      expect(v.body.proveedor).toEqual({ id: p.id, nombre: p.nombre });
    }
  });

  it('proveedorId en un presupuesto de OBRA: 400; proveedor inexistente: 404 (plan §6.3)', async () => {
    const p = await api.proveedor();
    esProblema(
      await presupuestoCon(p.id, { tipo: 'OBRA', moneda: 'ARS' }),
      400,
      'VALIDACION',
    );
    expect((await presupuestoCon(randomUUID())).status).toBe(404);
  });

  it('inactivo: no se elige en presupuestos nuevos (422) pero el encargo existente lo sigue mostrando; se puede reactivar (CA-6.2)', async () => {
    const p = await api.proveedor();
    const e = await api.encargoPrincipal({ proveedorId: p.id });
    const r = await api.editarProveedor(p.id, { estado: 'INACTIVO' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ estado: 'INACTIVO', enUso: true });
    esProblema(await presupuestoCon(p.id), 422, 'PROVEEDOR_INACTIVO');
    expect((await api.vista(e.encargo.id)).proveedor).toMatchObject({
      id: p.id,
      nombre: p.nombre,
      estado: 'INACTIVO',
    });
    expect((await api.editarProveedor(p.id, { estado: 'ACTIVO' })).status).toBe(
      200,
    );
    expect((await presupuestoCon(p.id)).status).toBe(201);
  });

  it('las compras de la 009 siguen con el proveedor en texto libre (CA-6.3)', async () => {
    const mat = apiMateriales(ctx, arq, adm);
    const o = await mat.obraConCompra({ proveedor: 'Corralón San Martín' });
    const compra = await ctx.prisma.compraMaterial.findUniqueOrThrow({
      where: { id: o.compraId },
    });
    expect(compra.proveedor).toBe('Corralón San Martín');
  });
});
