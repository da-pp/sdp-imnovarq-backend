// Spec 013, T004: productos del catálogo del estudio (RF-3, CA-4.1, regla 1).
// La Arquitecta da de alta productos con fotos (sin EXIF, hasta 8), ve costo y
// margen, edita con versión (hacia adelante, N-064) e inactiva; un producto
// inactivo no se ofrece; ningún otro perfil llega al catálogo (H15, CA-4.1).
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTerminaciones, type Producto } from './apoyo/terminaciones.js';

/** JPEG con EXIF (marca, modelo y ubicación) para ver que se limpia. */
const jpegConExif = () =>
  sharp({
    create: { width: 16, height: 16, channels: 3, background: '#808080' },
  })
    .withExif({
      IFD0: { Make: 'Telefono', Model: 'X' },
      IFD3: { GPSLatitudeRef: 'S', GPSLatitude: '34/1 35/1 0/1' },
    })
    .jpeg()
    .toBuffer();

describe('Catálogo del estudio: productos (RF-3)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let api: ReturnType<typeof apiTerminaciones>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    api = apiTerminaciones(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  it('alta con todos los campos: ACTIVO, con costo y margen para la Arquitecta, auditada e idempotente (CA-3.1, CA-3.2)', async () => {
    const cuerpo = api.cuerpoProducto({
      nombre: `Lámpara colgante ${randomUUID().slice(0, 6)}`,
      categoria: 'ILUMINACION',
      medidas: 'Ø 40 cm',
      precioVenta: '150000.00',
      costo: '90000.00',
      proveedor: 'Luces del Plata',
    });
    const r = await api.crearProducto(cuerpo);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toEqual({
      id: cuerpo.id,
      nombre: cuerpo.nombre,
      descripcion: cuerpo.descripcion,
      categoria: 'ILUMINACION',
      medidas: 'Ø 40 cm',
      precioVenta: '150000.00',
      costo: '90000.00',
      margen: { monto: '60000.00', porcentaje: '40.00' },
      proveedor: 'Luces del Plata',
      estado: 'ACTIVO',
      fotos: [],
      version: 0,
    });
    const [a] = await api.auditoria(cuerpo.id);
    expect(a).toMatchObject({
      accion: 'CATALOGO_PRODUCTO_CREADO',
      entidad: 'producto-catalogo',
      usuarioId: arq.usuarioId,
      obraId: null,
      ip: expect.any(String),
    });

    // Idempotente: mismo id y cuerpo, 200; otro cuerpo, 409.
    const otra = await api.crearProducto(cuerpo);
    expect(otra.status).toBe(200);
    expect(otra.body.id).toBe(cuerpo.id);
    esProblema(
      await api.crearProducto({ ...cuerpo, precioVenta: '1.00' }),
      409,
      'ID_EN_USO',
    );
    expect(
      await ctx.prisma.productoCatalogo.count({ where: { id: cuerpo.id } }),
    ).toBe(1);

    // La lista lo trae con el margen.
    const l = await api.productos('?categoria=ILUMINACION');
    expect(l.status, JSON.stringify(l.body)).toBe(200);
    expect((l.body as Producto[]).find((p) => p.id === cuerpo.id)).toEqual(
      r.body,
    );
  });

  it('margen exacto: costo mayor que el precio da margen negativo; montos con más de dos decimales, precio cero o costo negativo dan 400 (CA-3.2)', async () => {
    const p = await api.producto({ precioVenta: '0.30', costo: '0.10' });
    expect(p.margen).toEqual({ monto: '0.20', porcentaje: '66.67' });
    const perdida = await api.producto({
      precioVenta: '100.00',
      costo: '120.00',
    });
    expect(perdida.margen).toEqual({ monto: '-20.00', porcentaje: '-20.00' });

    for (const extra of [
      { precioVenta: '0' },
      { precioVenta: '10.001' },
      { costo: '-1.00' },
      { categoria: 'JARDIN' },
      { nombre: '' },
      { proveedor: '' },
    ])
      esProblema(await api.crearProducto(extra as never), 400, 'VALIDACION');
  });

  it('fotos por tus: sin EXIF, con miniatura, hasta 8 (la novena 422); quitar una borra el vínculo y no el archivo (CA-3.1, H17)', async () => {
    const p = await api.producto();
    const primera = await api.fotoProducto(p.id, await jpegConExif());
    const original = await api.descargar(
      `/catalogo-estudio/productos/${p.id}/fotos/${primera}`,
      arq,
    );
    expect(original.status).toBe(200);
    expect(original.headers['content-type']).toMatch(/^image\/jpeg/);
    expect(
      (await sharp(original.body as Buffer).metadata()).exif,
    ).toBeUndefined();
    const mini = await api.descargar(
      `/catalogo-estudio/productos/${p.id}/fotos/${primera}?miniatura=true`,
      arq,
    );
    expect(mini.status).toBe(200);
    expect(mini.headers['content-type']).toMatch(/^image\/webp/);

    for (let i = 0; i < 7; i++) await api.fotoProducto(p.id);
    const novena = await api.subirFotoProducto(p.id);
    expect(novena.res.status).toBe(422);

    const l = await api.productos();
    const fotos = (l.body as Producto[]).find((x) => x.id === p.id)!.fotos;
    expect(fotos).toHaveLength(8);
    expect(fotos[0].archivoId).toBe(primera);

    const q = await api.quitarFotoProducto(p.id, primera);
    expect(q.status).toBe(204);
    expect(
      await ctx.prisma.fotoProductoCatalogo.count({
        where: { productoId: p.id },
      }),
    ).toBe(7);
    expect(await ctx.prisma.archivo.count({ where: { id: primera } })).toBe(1);
    expect(
      (
        await api.descargar(
          `/catalogo-estudio/productos/${p.id}/fotos/${primera}`,
          arq,
        )
      ).status,
    ).toBe(404);
    // Con 7, se puede volver a subir.
    await api.fotoProducto(p.id);
  }, 60_000);

  it('editar con versión: precio y costo hacia adelante, auditado con antes y después; versión vieja 409; inactivar y filtrar (CA-3.1, N-064)', async () => {
    const p = await api.producto({ precioVenta: '1000.00', costo: '600.00' });
    const r = await api.editarProducto(p.id, {
      precioVenta: '1200.00',
      costo: '700.00',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      precioVenta: '1200.00',
      costo: '700.00',
      margen: { monto: '500.00', porcentaje: '41.67' },
      version: 1,
    });
    const e = (await api.auditoria(p.id)).find(
      (x) => x.accion === 'CATALOGO_PRODUCTO_EDITADO',
    );
    expect(e?.detalle).toMatchObject({
      antes: { precioVenta: '1000.00', costo: '600.00' },
      despues: { precioVenta: '1200.00', costo: '700.00' },
    });

    esProblema(
      await api.editarProducto(p.id, { nombre: 'Otro' }, arq, 0),
      409,
      'PRODUCTO_MODIFICADO',
    );

    const i = await api.editarProducto(p.id, { estado: 'INACTIVO' });
    expect(i.status, JSON.stringify(i.body)).toBe(200);
    expect(i.body.estado).toBe('INACTIVO');
    const inactivos = await api.productos('?estado=INACTIVO');
    expect((inactivos.body as Producto[]).map((x) => x.id)).toContain(p.id);
    const activos = await api.productos('?estado=ACTIVO');
    expect((activos.body as Producto[]).map((x) => x.id)).not.toContain(p.id);
    const porNombre = await api.productos(
      `?q=${encodeURIComponent(p.nombre.slice(-6).toUpperCase())}`,
    );
    expect((porNombre.body as Producto[]).map((x) => x.id)).toEqual([p.id]);

    const a = await api.editarProducto(p.id, { estado: 'ACTIVO' });
    expect(a.body.estado).toBe('ACTIVO');
  });

  it('un producto inactivo no se ofrece (422 PRODUCTO_INACTIVO); el ya ofrecido se puede elegir igual (CA-4.1, H6)', async () => {
    const o = await api.obraConCliente();
    const p = await api.producto();
    const delCatalogo = api.opcionCatalogo(p.id, '1');
    const sel = await api.seleccion(o.obra.id, {
      opciones: [api.opcionLibre(), delCatalogo],
    });
    await api.editarProducto(p.id, { estado: 'INACTIVO' });
    esProblema(
      await api.crearSeleccion(o.obra.id, {
        opciones: [api.opcionLibre(), api.opcionCatalogo(p.id)],
      }),
      422,
      'PRODUCTO_INACTIVO',
    );
    const r = await api.elegir(sel.id, delCatalogo.id!, o.cliente);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await api.ventaDe(sel.id)).not.toBeNull();
  });

  it('solo la Arquitecta: Administración, cliente, Diseñador, Contratista y Sis 403 en lista, alta, edición y fotos; el cliente no navega el catálogo (H15, CA-4.1)', async () => {
    const p = await api.producto();
    const foto = await api.fotoProducto(p.id);
    const o = await api.obraConCliente();
    const otros: Record<string, Sesion> = {
      adm,
      cliente: o.cliente,
      dis: await sesionComo(ctx, 'DISENADOR'),
      contratista: await sesionComo(ctx, 'CONTRATISTA'),
      sis: await sesionComo(ctx, 'SISTEMA'),
    };
    const obtenido: Record<string, number> = {};
    for (const [quien, s] of Object.entries(otros)) {
      obtenido[`${quien} GET`] = (await api.productos('', s)).status;
      obtenido[`${quien} POST`] = (await api.crearProducto({}, s)).status;
      obtenido[`${quien} PATCH`] = (
        await api.editarProducto(p.id, { nombre: 'x' }, s, 0)
      ).status;
      obtenido[`${quien} foto`] = (
        await api.descargar(
          `/catalogo-estudio/productos/${p.id}/fotos/${foto}`,
          s,
        )
      ).status;
      obtenido[`${quien} quitar`] = (
        await api.quitarFotoProducto(p.id, foto, s)
      ).status;
      obtenido[`${quien} subir`] = (
        await api.subirFotoProducto(p.id, s)
      ).res.status;
    }
    expect(obtenido).toEqual(
      Object.fromEntries(Object.keys(obtenido).map((k) => [k, 403])),
    );
    expect(await api.versionProducto(p.id)).toBe(0);
  }, 60_000);
});
