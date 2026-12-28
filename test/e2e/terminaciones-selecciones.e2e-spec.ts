// Spec 013, T005: selecciones de terminaciones (RF-1). La Arquitecta crea una
// selección con fecha límite y de 2 a 4 opciones (libres con foto sin EXIF o
// link, o del catálogo), con una recomendada como máximo; se avisa al titular;
// las opciones no cambian (H3): solo se prorroga o se cancela con motivo;
// estados de la obra (H11) y perfiles que no crean.
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import { type Sesion, sesionComo } from './apoyo/sesion.js';
import {
  apiTerminaciones,
  type Seleccion,
  type VistaTerminaciones,
} from './apoyo/terminaciones.js';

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

describe('Terminaciones: selecciones (RF-1)', () => {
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

  it('crea con 3 opciones (foto sin EXIF, link, precio, medidas, notas) y una recomendada: 201, historial, auditoría, email al titular e idempotente (CA-1.1, CA-1.2)', async () => {
    const o = await api.obraConCliente();
    const fotoId = await api.fotoOpcion(o.obra.id, await jpegConExif());
    const opciones = [
      api.opcionLibre({
        titulo: 'Monocomando FV Arizona',
        fotoId,
        link: undefined,
        recomendada: true,
      }),
      api.opcionLibre({ titulo: 'Monocomando Hydros' }),
      api.opcionLibre({
        titulo: 'Monocomando Peirano',
        precioOrientativo: undefined,
        medidas: undefined,
        notas: undefined,
      }),
    ];
    const cuerpo = api.cuerpoSeleccion({
      ubicacion: 'Baño principal',
      titulo: 'Grifería baño principal',
      fechaLimite: api.hoy(10),
      opciones,
    });
    const r = await api.crearSeleccion(o.obra.id, cuerpo);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const s = r.body as Seleccion;
    expect(s).toMatchObject({
      id: cuerpo.id,
      ubicacion: 'Baño principal',
      titulo: 'Grifería baño principal',
      descripcion: cuerpo.descripcion,
      fechaLimite: api.hoy(10),
      vencida: false,
      estado: 'ABIERTA',
      opcionElegidaId: null,
      elegidaEn: null,
      estadoCompra: null,
      motivoCancelacion: null,
      version: 0,
      puedo: {
        elegir: false,
        prorrogar: true,
        cancelar: true,
        reabrir: false,
        marcarCompra: false,
      },
    });
    expect(s.opciones).toEqual([
      expect.objectContaining({
        id: opciones[0].id,
        orden: 1,
        titulo: 'Monocomando FV Arizona',
        recomendada: true,
        link: null,
        precioOrientativo: '85000.00',
        medidas: '25 x 18 cm',
        notas: 'Terminación cromo',
        delCatalogo: false,
        cantidad: null,
        fotos: [expect.objectContaining({ archivoId: fotoId })],
      }),
      expect.objectContaining({
        id: opciones[1].id,
        orden: 2,
        recomendada: false,
        link: 'https://tienda.ejemplo.com/fv-arizona',
        fotos: [],
      }),
      expect.objectContaining({
        id: opciones[2].id,
        orden: 3,
        precioOrientativo: null,
        medidas: null,
        notas: null,
      }),
    ]);

    // La foto se guarda sin EXIF y el cliente la ve por la ruta de la opción.
    const foto = await api.descargar(
      `/opciones-seleccion/${opciones[0].id}/fotos/${fotoId}`,
      o.cliente,
    );
    expect(foto.status).toBe(200);
    expect(foto.headers['content-type']).toMatch(/^image\/jpeg/);
    expect((await sharp(foto.body as Buffer).metadata()).exif).toBeUndefined();

    // Historial, auditoría y email.
    expect(
      await ctx.prisma.cambioSeleccion.findMany({
        where: { seleccionId: cuerpo.id },
        select: { de: true, a: true, usuarioId: true },
      }),
    ).toEqual([{ de: null, a: 'ABIERTA', usuarioId: arq.usuarioId }]);
    expect((await api.auditoria(cuerpo.id))[0]).toMatchObject({
      accion: 'TERMINACIONES_SELECCION_CREADA',
      entidad: 'seleccion',
      usuarioId: arq.usuarioId,
      obraId: o.obra.id,
      ip: expect.any(String),
    });
    const aviso = await api.esperarEmail(
      o.usuario.email,
      'SELECCION_ENVIADA',
      'seleccionId',
      cuerpo.id,
    );
    expect(aviso.datos).toMatchObject({
      titulo: 'Grifería baño principal',
      ubicacion: 'Baño principal',
      fechaLimite: api.hoy(10),
    });

    // Reintento con el mismo id: 200 y nada nuevo; otro cuerpo: 409.
    const otra = await api.crearSeleccion(o.obra.id, cuerpo);
    expect(otra.status).toBe(200);
    expect(otra.body.id).toBe(cuerpo.id);
    esProblema(
      await api.crearSeleccion(o.obra.id, { ...cuerpo, titulo: 'Otra cosa' }),
      409,
      'ID_EN_USO',
    );
    expect(
      await ctx.prisma.opcionSeleccion.count({
        where: { seleccionId: cuerpo.id },
      }),
    ).toBe(3);

    // La vista de la obra la trae, con lo que puede hacer la Arquitecta.
    const v = await api.vista(o.obra.id);
    expect(v.status, JSON.stringify(v.body)).toBe(200);
    const vista = v.body as VistaTerminaciones;
    expect(vista.obra).toEqual({
      id: o.obra.id,
      nombre: o.obra.nombre,
      estado: 'PENDIENTE_DE_INICIO',
    });
    expect(vista.puedo).toEqual({ crear: true, agendar: true });
    expect(vista.selecciones.map((x) => x.id)).toEqual([cuerpo.id]);
    expect(vista.visitas).toEqual([]);
  });

  it('forma: de 2 a 4 opciones, una recomendada como máximo, libre con foto o link, catálogo sin foto ni precio; fecha pasada y textos largos 400 (CA-1.1, H2)', async () => {
    const o = await api.obraConCliente();
    const p = await api.producto();
    const libre = api.opcionLibre;
    const casos: Record<string, object> = {
      'una opción': { opciones: [libre()] },
      'cinco opciones': {
        opciones: [libre(), libre(), libre(), libre(), libre()],
      },
      'dos recomendadas': {
        opciones: [libre({ recomendada: true }), libre({ recomendada: true })],
      },
      'libre sin foto ni link': {
        opciones: [libre(), libre({ link: undefined })],
      },
      'libre con cantidad': { opciones: [libre(), libre({ cantidad: '2' })] },
      'catálogo con link': {
        opciones: [
          libre(),
          api.opcionCatalogo(p.id, '1', { link: 'https://x.com' }),
        ],
      },
      'catálogo con precio orientativo': {
        opciones: [
          libre(),
          api.opcionCatalogo(p.id, '1', { precioOrientativo: '10.00' }),
        ],
      },
      'catálogo con cantidad 0': {
        opciones: [libre(), api.opcionCatalogo(p.id, '0')],
      },
      'precio con tres decimales': {
        opciones: [libre(), libre({ precioOrientativo: '10.001' })],
      },
      'fecha pasada': { fechaLimite: api.hoy(-1) },
      'ubicación de 121 caracteres': { ubicacion: 'x'.repeat(121) },
      'sin título': { titulo: '' },
    };
    const obtenido: Record<string, unknown> = {};
    for (const [caso, d] of Object.entries(casos)) {
      const r = await api.crearSeleccion(o.obra.id, d);
      obtenido[caso] = { status: r.status, codigo: r.body?.codigo };
    }
    expect(obtenido).toEqual(
      Object.fromEntries(
        Object.keys(casos).map((k) => [
          k,
          { status: 400, codigo: 'VALIDACION' },
        ]),
      ),
    );
    expect(
      await ctx.prisma.seleccion.count({ where: { obraId: o.obra.id } }),
    ).toBe(0);

    // Sin recomendada y con fecha de hoy, vale.
    expect(
      (
        await api.crearSeleccion(o.obra.id, {
          fechaLimite: api.hoy(),
          opciones: [libre(), libre()],
        })
      ).status,
    ).toBe(201);
  });

  it('fotos: de otra obra, subida por otro o ya usada en otra opción, 422 ARCHIVO_INVALIDO (CA-1.1)', async () => {
    const o = await api.obraConCliente();
    const otra = await api.obraConCliente();
    const ajena = await api.fotoOpcion(otra.obra.id);
    esProblema(
      await api.crearSeleccion(o.obra.id, {
        opciones: [
          api.opcionLibre({ fotoId: ajena, link: undefined }),
          api.opcionLibre(),
        ],
      }),
      422,
      'ARCHIVO_INVALIDO',
    );
    const usada = await api.fotoOpcion(o.obra.id);
    await api.seleccion(o.obra.id, {
      opciones: [
        api.opcionLibre({ fotoId: usada, link: undefined }),
        api.opcionLibre(),
      ],
    });
    esProblema(
      await api.crearSeleccion(o.obra.id, {
        opciones: [
          api.opcionLibre({ fotoId: usada, link: undefined }),
          api.opcionLibre(),
        ],
      }),
      422,
      'ARCHIVO_INVALIDO',
    );
    esProblema(
      await api.crearSeleccion(o.obra.id, {
        opciones: [
          api.opcionLibre({ fotoId: randomUUID(), link: undefined }),
          api.opcionLibre(),
        ],
      }),
      422,
      'ARCHIVO_INVALIDO',
    );
  });

  it('solo la Arquitecta crea: cliente, Administración, Diseñador de la obra, Contratista y Sis 403; ninguno sube fotos de opción (CA-1.1)', async () => {
    const o = await api.obraConDisenador();
    const quienes: Record<string, Sesion> = {
      cliente: o.cliente,
      adm,
      dis: o.dis,
      contratista: await sesionComo(ctx, 'CONTRATISTA'),
      sis: await sesionComo(ctx, 'SISTEMA'),
    };
    const obtenido: Record<string, number> = {};
    for (const [quien, s] of Object.entries(quienes)) {
      obtenido[`${quien} crear`] = (
        await api.crearSeleccion(o.obra.id, {}, s)
      ).status;
      obtenido[`${quien} foto`] = (
        await api.subirFotoOpcion(o.obra.id, s)
      ).res.status;
    }
    expect(obtenido).toEqual(
      Object.fromEntries(Object.keys(obtenido).map((k) => [k, 403])),
    );
  });

  it('estados de la obra: Pendiente de inicio, En curso y Suspendida admiten; Finalizada y Cancelada 409 TRANSICION_INVALIDA (H11)', async () => {
    const obtenido: Record<string, number> = {};
    for (const estado of [
      'EN_CURSO',
      'SUSPENDIDA',
      'FINALIZADA',
      'CANCELADA',
    ] as const) {
      const o = await api.obraConCliente();
      await api.forzarEstado(o.obra.id, estado);
      const r = await api.crearSeleccion(o.obra.id);
      obtenido[estado] = r.status;
      if (r.status === 409) esProblema(r, 409, 'TRANSICION_INVALIDA');
    }
    expect(obtenido).toEqual({
      EN_CURSO: 201,
      SUSPENDIDA: 201,
      FINALIZADA: 409,
      CANCELADA: 409,
    });
  }, 60_000);

  it('prórroga: solo en ABIERTA y con fecha desde hoy; vuelve a armar los avisos; versión vieja 409; el cliente no prorroga (H3, H12)', async () => {
    const o = await api.obraConCliente();
    const s = await api.seleccion(o.obra.id, { fechaLimite: api.hoy(2) });
    await ctx.prisma.seleccion.update({
      where: { id: s.id },
      data: {
        recordatorioEnviadoEn: new Date(),
        vencimientoAvisadoEn: new Date(),
      },
    });
    esProblema(await api.prorrogar(s.id, api.hoy(-1)), 400, 'VALIDACION');
    expect((await api.prorrogar(s.id, api.hoy(20), o.cliente)).status).toBe(
      403,
    );
    esProblema(
      await api.prorrogar(s.id, api.hoy(20), arq, 7),
      409,
      'SELECCION_MODIFICADA',
    );
    const r = await api.prorrogar(s.id, api.hoy(20));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      fechaLimite: api.hoy(20),
      estado: 'ABIERTA',
      version: 1,
    });
    const fila = await ctx.prisma.seleccion.findUniqueOrThrow({
      where: { id: s.id },
    });
    expect({
      recordatorio: fila.recordatorioEnviadoEn,
      vencida: fila.vencimientoAvisadoEn,
    }).toEqual({ recordatorio: null, vencida: null });
    expect((await api.auditoria(s.id)).map((x) => x.accion)).toContain(
      'TERMINACIONES_SELECCION_PRORROGADA',
    );
  });

  it('cancelar: con motivo (sin motivo 400), queda CANCELADA y es final: no se prorroga, ni se cancela, ni se elige (H3)', async () => {
    const o = await api.obraConCliente();
    const s = await api.seleccion(o.obra.id);
    esProblema(await api.cancelar(s.id, undefined), 400, 'VALIDACION');
    expect((await api.cancelar(s.id, 'x', o.cliente)).status).toBe(403);
    const r = await api.cancelar(s.id, 'Cambió el diseño del baño');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      estado: 'CANCELADA',
      motivoCancelacion: 'Cambió el diseño del baño',
      puedo: { prorrogar: false, cancelar: false, elegir: false },
    });
    expect(
      (
        await ctx.prisma.cambioSeleccion.findMany({
          where: { seleccionId: s.id },
          orderBy: { createdAt: 'asc' },
          select: { de: true, a: true, motivo: true },
        })
      ).at(-1),
    ).toEqual({
      de: 'ABIERTA',
      a: 'CANCELADA',
      motivo: 'Cambió el diseño del baño',
    });
    expect((await api.auditoria(s.id)).map((x) => x.accion)).toContain(
      'TERMINACIONES_SELECCION_CANCELADA',
    );
    esProblema(
      await api.prorrogar(s.id, api.hoy(30)),
      409,
      'TRANSICION_INVALIDA',
    );
    esProblema(await api.cancelar(s.id, 'otra'), 409, 'TRANSICION_INVALIDA');
    esProblema(
      await api.elegir(s.id, s.opciones[0].id, o.cliente),
      409,
      'TRANSICION_INVALIDA',
    );
  });

  it('opción del catálogo: copia nombre, medidas y precio; la foto del producto ofrecido se ve por la ruta de la opción y la de otro producto da 404 (CA-4.1)', async () => {
    const o = await api.obraConCliente();
    const p = await api.producto({ medidas: '60 x 45 cm' });
    const fotoP = await api.fotoProducto(p.id);
    const otro = await api.producto();
    const fotoOtro = await api.fotoProducto(otro.id);
    const op = api.opcionCatalogo(p.id, '1.5', { recomendada: true });
    const s = await api.seleccion(o.obra.id, {
      opciones: [api.opcionLibre(), op],
    });
    expect(s.opciones[1]).toMatchObject({
      id: op.id,
      orden: 2,
      titulo: p.nombre,
      medidas: '60 x 45 cm',
      recomendada: true,
      delCatalogo: true,
      cantidad: '1.50',
      precioVenta: p.precioVenta,
      total: '225000.00',
      fotos: [expect.objectContaining({ archivoId: fotoP })],
      producto: expect.objectContaining({ id: p.id, costo: p.costo }),
    });
    expect(
      (
        await api.descargar(
          `/opciones-seleccion/${op.id}/fotos/${fotoP}`,
          o.cliente,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await api.descargar(
          `/opciones-seleccion/${op.id}/fotos/${fotoOtro}`,
          o.cliente,
        )
      ).status,
    ).toBe(404);
  });
});
