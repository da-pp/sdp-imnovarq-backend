// Spec 011, T005: carga de gastos de caja chica (RF-2, regla 1). El
// responsable carga con recibo (foto sin EXIF o PDF); quien no es responsable
// no carga; la advertencia de saldo negativo es exacta con cargas
// simultáneas; con la obra cancelada o cerrada no se carga; los pendientes de
// la Arquitecta muestran lo cargado.
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import {
  type Contexto,
  crearAppDePrueba,
  esProblema,
} from './apoyo/app-de-prueba.js';
import {
  apiCajaChica,
  ENTIDAD_RECIBO,
  type Gasto,
} from './apoyo/caja-chica.js';
import { crearUsuario } from './apoyo/datos.js';
import { archivoDePrueba, diaArgentina } from './apoyo/legajos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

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

type Pendiente = {
  obra: { id: string; nombre: string };
  fondoId: string;
  saldo: string;
  gastos: (Pick<
    Gasto,
    | 'id'
    | 'concepto'
    | 'monto'
    | 'fecha'
    | 'proveedor'
    | 'superaSaldo'
    | 'saldoTrasCarga'
    | 'cargadoPor'
  > & { version: number })[];
};

describe('Caja chica: gastos (RF-2)', () => {
  let ctx: Contexto;
  let adm: Sesion;
  let arq: Sesion;
  let api: ReturnType<typeof apiCajaChica>;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiCajaChica(ctx, arq, adm);
  });
  afterAll(() => ctx?.cerrar());

  const disenador = async () => {
    const usuario = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    return { usuario, sesion: await iniciarSesion(ctx, usuario.email) };
  };

  /** Obra con fondo de `monto` y un Diseñador responsable. */
  const conFondo = async (monto = '10000.00') => {
    const obra = await api.obraNueva();
    const d = await disenador();
    const f = await api.fondo({
      obraId: obra.id,
      responsableId: d.usuario.id,
      monto,
    });
    return { obra, d, fondoId: f.fondo.id };
  };

  it('el responsable Diseñador carga con recibo: queda Cargado, sin EXIF, auditado e idempotente (CA-2.1, CA-2.2)', async () => {
    const { obra, d, fondoId } = await conFondo();
    const reciboId = await api.subirRecibo(obra.id, d.sesion, {
      contenido: await jpegConExif(),
    });
    const id = randomUUID();
    const cuerpo = {
      id,
      concepto: 'Tornillos y tarugos',
      monto: '1500.5',
      fecha: diaArgentina(-1),
      proveedor: 'Ferretería del barrio',
      reciboId,
    };
    const r = await api.post(
      `/caja-chica/fondos/${fondoId}/gastos`,
      cuerpo,
      d.sesion,
    );
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.gasto).toEqual({
      id,
      concepto: 'Tornillos y tarugos',
      monto: '1500.50',
      fecha: diaArgentina(-1),
      proveedor: 'Ferretería del barrio',
      estado: 'CARGADO',
      superaSaldo: false,
      saldoTrasCarga: '8499.50',
      motivo: null,
      cargadoPor: {
        id: d.usuario.id,
        nombre: d.usuario.nombre,
        apellido: d.usuario.apellido,
      },
      revisadoPor: null,
      revisadoEn: null,
      reintegroId: null,
      tieneRecibo: true,
      version: 0,
    });
    expect(r.body.resumen).toMatchObject({
      saldo: '8499.50',
      gastado: expect.objectContaining({
        CARGADO: '1500.50',
        total: '1500.50',
      }),
    });

    // Reintento: 200 con el mismo gasto; otro cuerpo con el mismo id: 409.
    const otra = await api.post(
      `/caja-chica/fondos/${fondoId}/gastos`,
      cuerpo,
      d.sesion,
    );
    expect(otra.status).toBe(200);
    expect(otra.body.gasto.id).toBe(id);
    esProblema(
      await api.post(
        `/caja-chica/fondos/${fondoId}/gastos`,
        { ...cuerpo, monto: '99.00' },
        d.sesion,
      ),
      409,
      'ID_EN_USO',
    );
    expect(await ctx.prisma.gastoCajaChica.count({ where: { fondoId } })).toBe(
      1,
    );

    const [a] = await api.auditoria(id);
    expect(a).toMatchObject({
      accion: 'CAJA_CHICA_GASTO_CARGADO',
      entidad: 'gasto-caja-chica',
      usuarioId: d.usuario.id,
      obraId: obra.id,
    });

    // El recibo guardado no tiene EXIF ni ubicación (CA-2.1).
    const recibo = await api.descargar(
      `/caja-chica/gastos/${id}/recibo`,
      d.sesion,
    );
    expect(recibo.status).toBe(200);
    expect(recibo.headers['content-type']).toMatch(/^image\/jpeg/);
    expect(
      (await sharp(recibo.body as Buffer).metadata()).exif,
    ).toBeUndefined();

    // La rendición lo muestra.
    const rend = await api.rendicion(obra.id, d.sesion);
    expect(rend.body.gastos.map((g: Gasto) => g.id)).toEqual([id]);
  });

  it('el reintento de quien ya cargó el gasto lo recibe aunque cambie el responsable (T018, Const. VI)', async () => {
    const { obra, d, fondoId } = await conFondo();
    const reciboId = await api.subirRecibo(obra.id, d.sesion);
    const cuerpo = {
      id: randomUUID(),
      concepto: 'Cinta',
      monto: '100.00',
      fecha: diaArgentina(-1),
      proveedor: 'Ferretería',
      reciboId,
    };
    const url = `/caja-chica/fondos/${fondoId}/gastos`;
    expect((await api.post(url, cuerpo, d.sesion)).status).toBe(201);
    const otro = await disenador();
    expect(
      (await api.cambiarResponsable(fondoId, otro.usuario.id)).status,
    ).toBe(200);
    const r = await api.post(url, cuerpo, d.sesion);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.gasto.id).toBe(cuerpo.id);
    // Un gasto nuevo del responsable anterior ya no se acepta.
    const nuevo = await api.post(
      url,
      { ...cuerpo, id: randomUUID() },
      d.sesion,
    );
    expect(nuevo.status).toBe(404);
  });

  it('el recibo puede ser PDF (H4)', async () => {
    const { obra, d, fondoId } = await conFondo();
    const reciboId = await api.subirRecibo(obra.id, d.sesion, { pdf: true });
    const r = await api.cargarGasto(fondoId, obra.id, d.sesion, { reciboId });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const recibo = await api.descargar(
      `/caja-chica/gastos/${r.body.gasto.id}/recibo`,
      arq,
    );
    expect(recibo.status).toBe(200);
    expect(recibo.headers['content-type']).toMatch(/^application\/pdf/);
  });

  it('sin recibo 400; recibo ajeno, de otra obra o ya usado 422 (regla 1)', async () => {
    const { obra, d, fondoId } = await conFondo();
    const ruta = `/caja-chica/fondos/${fondoId}/gastos`;
    const base = {
      id: randomUUID(),
      concepto: 'Cinta',
      monto: '100.00',
      fecha: diaArgentina(),
      proveedor: 'Kiosco',
    };
    esProblema(await api.post(ruta, base, d.sesion), 400, 'VALIDACION');

    // Archivo de esa obra subido por otro usuario.
    const ajeno = await archivoDePrueba(ctx, {
      entidad: ENTIDAD_RECIBO,
      entidadId: obra.id,
      subidoPorId: adm.usuarioId,
    });
    esProblema(
      await api.cargarGasto(fondoId, obra.id, d.sesion, { reciboId: ajeno.id }),
      422,
      'COMPROBANTE_INVALIDO',
    );

    // Recibo del mismo responsable, de otra obra.
    const otraObra = await api.obraNueva();
    await api.fondo({ obraId: otraObra.id, responsableId: d.usuario.id });
    const deOtra = await api.subirRecibo(otraObra.id, d.sesion);
    esProblema(
      await api.cargarGasto(fondoId, obra.id, d.sesion, { reciboId: deOtra }),
      422,
      'COMPROBANTE_INVALIDO',
    );

    // Un archivo de otra entidad o inexistente.
    const comprobante = await api.subirComprobante(obra.id);
    for (const reciboId of [comprobante, randomUUID()])
      esProblema(
        await api.cargarGasto(fondoId, obra.id, d.sesion, { reciboId }),
        422,
        'COMPROBANTE_INVALIDO',
      );

    // Ya usado por otro gasto.
    const reciboId = await api.subirRecibo(obra.id, d.sesion);
    expect(
      (await api.cargarGasto(fondoId, obra.id, d.sesion, { reciboId })).status,
    ).toBe(201);
    esProblema(
      await api.cargarGasto(fondoId, obra.id, d.sesion, { reciboId }),
      422,
      'COMPROBANTE_INVALIDO',
    );

    // Forma: monto cero, más de dos decimales, fecha futura, campos de más.
    const r2 = await api.subirRecibo(obra.id, d.sesion);
    for (const extra of [
      { monto: '0' },
      { monto: '1.234' },
      { fecha: diaArgentina(1) },
      { moneda: 'USD' },
      { concepto: '' },
    ])
      esProblema(
        await api.cargarGasto(fondoId, obra.id, d.sesion, {
          reciboId: r2,
          ...extra,
        }),
        400,
        'VALIDACION',
      );
  });

  it('solo el responsable carga: Arquitecta y Administración 403, otro Diseñador 404, perfiles externos 403 (H1)', async () => {
    const { obra, d, fondoId } = await conFondo();
    const otro = await disenador();
    const reciboId = await api.subirRecibo(obra.id, d.sesion);

    for (const s of [arq, adm])
      esProblema(
        await api.cargarGasto(fondoId, obra.id, s, { reciboId }),
        403,
        'SIN_PERMISO',
      );
    esProblema(
      await api.cargarGasto(fondoId, obra.id, otro.sesion, { reciboId }),
      404,
      'NO_ENCONTRADO',
    );
    const contratista = await sesionComo(ctx, 'CONTRATISTA');
    esProblema(
      await api.cargarGasto(fondoId, obra.id, contratista, { reciboId }),
      403,
      'SIN_PERMISO',
    );
    esProblema(
      await api.cargarGasto(randomUUID(), obra.id, d.sesion, { reciboId }),
      404,
      'NO_ENCONTRADO',
    );

    // La subida del recibo también es solo del responsable.
    await expect(api.subirRecibo(obra.id, arq)).rejects.toThrow(/403/);
    await expect(api.subirRecibo(obra.id, otro.sesion)).rejects.toThrow(/404/);
    await expect(
      api.subirRecibo((await api.obraNueva()).id, d.sesion),
    ).rejects.toThrow(/404/);

    // La Arquitecta responsable carga (H1).
    const obraArq = await api.obraNueva();
    const fArq = await api.fondo({
      obraId: obraArq.id,
      responsableId: arq.usuarioId,
    });
    const deArq = await api.cargarGasto(fArq.fondo.id, obraArq.id, arq);
    expect(deArq.status, JSON.stringify(deArq.body)).toBe(201);
  });

  it('el gasto que supera el saldo se guarda con advertencia y el saldo queda negativo (CA-2.3)', async () => {
    const { obra, d, fondoId } = await conFondo('1000.00');
    const r = await api.cargarGasto(fondoId, obra.id, d.sesion, {
      monto: '1200.10',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.gasto).toMatchObject({
      superaSaldo: true,
      saldoTrasCarga: '-200.10',
    });
    expect(r.body.resumen.saldo).toBe('-200.10');

    // La Arquitecta lo ve con la advertencia en los pendientes y en el detalle.
    const p = (await api.get('/caja-chica/pendientes', arq))
      .body as Pendiente[];
    const delFondo = p.find((x) => x.fondoId === fondoId)!;
    expect(delFondo.saldo).toBe('-200.10');
    expect(delFondo.gastos[0]).toMatchObject({
      id: r.body.gasto.id,
      superaSaldo: true,
      saldoTrasCarga: '-200.10',
    });
    const det = await api.rendicion(obra.id, arq);
    expect(det.body.gastos[0]).toMatchObject({ superaSaldo: true });
  });

  it('dos cargas simultáneas calculan saldos encadenados (CA-2.3, plan §10)', async () => {
    const { obra, d, fondoId } = await conFondo('1000.00');
    const [r1, r2] = await Promise.all([
      api.subirRecibo(obra.id, d.sesion),
      api.subirRecibo(obra.id, d.sesion),
    ]);
    const rs = await Promise.all([
      api.cargarGasto(fondoId, obra.id, d.sesion, {
        monto: '600.00',
        reciboId: r1,
      }),
      api.cargarGasto(fondoId, obra.id, d.sesion, {
        monto: '600.00',
        reciboId: r2,
      }),
    ]);
    expect(rs.map((x) => x.status)).toEqual([201, 201]);
    const saldos = new Set(rs.map((x) => x.body.gasto.saldoTrasCarga));
    expect(saldos).toEqual(new Set(['-200.00', '400.00']));
    expect(
      rs
        .filter((x) => x.body.gasto.superaSaldo)
        .map((x) => x.body.gasto.saldoTrasCarga),
    ).toEqual(['-200.00']);
    expect((await api.rendicion(obra.id, adm)).body.resumen.saldo).toBe(
      '-200.00',
    );
  });

  it('con la obra cancelada, finalizada, en garantía o cerrada no se carga; suspendida sí (CA-2.4, H13)', async () => {
    const { obra, d, fondoId } = await conFondo();
    const reciboId = await api.subirRecibo(obra.id, d.sesion);
    for (const estado of [
      'CANCELADA',
      'FINALIZADA',
      'EN_GARANTIA',
      'CERRADA',
    ] as const) {
      await api.forzarEstado(obra.id, estado);
      esProblema(
        await api.cargarGasto(fondoId, obra.id, d.sesion, { reciboId }),
        409,
        'TRANSICION_INVALIDA',
      );
      // La subida del recibo también se rechaza.
      await expect(api.subirRecibo(obra.id, d.sesion)).rejects.toThrow(/409/);
    }
    await api.forzarEstado(obra.id, 'SUSPENDIDA');
    expect(
      (await api.cargarGasto(fondoId, obra.id, d.sesion, { reciboId })).status,
    ).toBe(201);
  });

  it('pendientes: la Arquitecta ve los Cargado por obra; Administración no; el Diseñador recibe [] (CA-2.2)', async () => {
    const { obra, d, fondoId } = await conFondo();
    const g1 = await api.cargarGasto(fondoId, obra.id, d.sesion, {
      concepto: 'Lija',
      monto: '300.00',
    });
    const g2 = await api.cargarGasto(fondoId, obra.id, d.sesion, {
      concepto: 'Pintura',
      monto: '700.00',
    });

    const deArq = await api.get('/caja-chica/pendientes', arq);
    expect(deArq.status, JSON.stringify(deArq.body)).toBe(200);
    const fila = (deArq.body as Pendiente[]).find((x) => x.fondoId === fondoId);
    expect(fila).toEqual({
      obra: { id: obra.id, nombre: obra.nombre },
      fondoId,
      saldo: '9000.00',
      gastos: [
        {
          id: g1.body.gasto.id,
          concepto: 'Lija',
          monto: '300.00',
          fecha: diaArgentina(),
          proveedor: 'Ferretería del barrio',
          superaSaldo: false,
          saldoTrasCarga: '9700.00',
          cargadoPor: {
            id: d.usuario.id,
            nombre: d.usuario.nombre,
            apellido: d.usuario.apellido,
          },
          version: 0,
        },
        expect.objectContaining({ id: g2.body.gasto.id }),
      ],
    });

    const deAdm = (await api.get('/caja-chica/pendientes', adm))
      .body as Pendiente[];
    expect(deAdm.find((x) => x.fondoId === fondoId)).toBeUndefined();
    const deDis = await api.get('/caja-chica/pendientes', d.sesion);
    expect(deDis.status).toBe(200);
    expect(deDis.body).toEqual([]);

    // La lista de fondos cuenta los pendientes.
    const lista = await api.get('/caja-chica', adm);
    expect(
      (lista.body as { id: string; pendientes: object }[]).find(
        (x) => x.id === fondoId,
      )?.pendientes,
    ).toEqual({ porAprobar: 2, porReintegrar: 0 });
  });

  it('recibo con el alcance del fondo; miniatura de la foto (plan §6.2)', async () => {
    const { obra, d, fondoId } = await conFondo();
    const otro = await disenador();
    const g = await api.cargarGasto(fondoId, obra.id, d.sesion);
    const ruta = `/caja-chica/gastos/${g.body.gasto.id}/recibo`;
    for (const s of [adm, arq, d.sesion])
      expect((await api.descargar(ruta, s)).status).toBe(200);
    esProblema(await api.get(ruta, otro.sesion), 404, 'NO_ENCONTRADO');
    esProblema(
      await api.get(`/caja-chica/gastos/${randomUUID()}/recibo`, adm),
      404,
      'NO_ENCONTRADO',
    );
    // La miniatura WebP llega cuando la genera la cola.
    await expect
      .poll(
        async () =>
          (await api.descargar(`${ruta}?miniatura=true`, arq)).headers[
            'content-type'
          ],
        { timeout: 10_000 },
      )
      .toMatch(/^image\/webp/);
  });
});
