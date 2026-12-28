// Spec 011, T007: qué ve cada perfil en la caja chica (plan §6.7, Const. II)
// y regla 2 (la caja chica es del estudio). Los seis perfiles y el contacto
// recorren lecturas y escrituras; las respuestas no traen datos del cliente ni
// del presupuesto; los archivos van fuera de la carpeta del cliente; cada
// acción deja su fila de auditoría.
import { randomUUID } from 'node:crypto';
import { ArchivosService } from '../../src/modules/archivos/archivos.service.js';
import { carpetaDeCliente } from '../../src/modules/archivos/archivos.service.js';
import { type Contexto, crearAppDePrueba } from './apoyo/app-de-prueba.js';
import {
  apiCajaChica,
  ENTIDAD_COMPROBANTE_CAJA,
  ENTIDAD_RECIBO,
} from './apoyo/caja-chica.js';
import { crearUsuario } from './apoyo/datos.js';
import { diaArgentina } from './apoyo/legajos.js';
import { crearContacto } from './apoyo/presupuestos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';

/** Todas las claves del JSON, a cualquier profundidad. */
function claves(v: unknown, acc = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) claves(x, acc);
  else if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      acc.add(k);
      claves(x, acc);
    }
  return acc;
}

/** Claves de la obra que no van en caja chica (H11, regla 2). */
const DEL_CLIENTE = [
  'cliente',
  'clienteId',
  'presupuesto',
  'presupuestoId',
  'direccion',
  'email',
  'telefono',
];

describe('Visibilidad de caja chica por perfil (plan §6.7, regla 2)', () => {
  let ctx: Contexto;
  let api: ReturnType<typeof apiCajaChica>;
  const s: Record<string, Sesion> = {};
  const ids: Record<string, string> = {};
  let clienteId: string;
  let clienteEmail: string;

  beforeAll(async () => {
    ctx = await crearAppDePrueba();
    s.adm = await sesionComo(ctx, 'ADMINISTRACION');
    s.arq = await sesionComo(ctx, 'ARQUITECTA');
    api = apiCajaChica(ctx, s.arq, s.adm);

    const o = await api.obraConCliente();
    ids.obra = o.obra.id;
    clienteId = o.obra.clienteId;
    clienteEmail = o.usuario.email;
    s.cliente = o.cliente;
    s.contacto = await iniciarSesion(
      ctx,
      (await crearContacto(ctx, clienteId, 'COMPLETO')).email,
    );
    const dis = await crearUsuario(ctx, { perfil: 'DISENADOR' });
    s.dis = await iniciarSesion(ctx, dis.email);
    s.otro = await sesionComo(ctx, 'DISENADOR');
    s.contratista = await sesionComo(ctx, 'CONTRATISTA');
    s.sis = await sesionComo(ctx, 'SISTEMA');

    // Primero la Arquitecta como responsable, después el Diseñador (H3).
    const f = await api.fondo({
      obraId: ids.obra,
      responsableId: s.arq.usuarioId,
    });
    ids.fondo = f.fondo.id;
    const cambio = await api.cambiarResponsable(ids.fondo, dis.id);
    if (cambio.status !== 200) throw new Error(JSON.stringify(cambio.body));
    const a = await api.ampliar(ids.fondo, ids.obra, { fecha: diaArgentina() });
    ids.ampliacion = a.body.ampliacion.id;
    const g1 = await api.cargarGasto(ids.fondo, ids.obra, s.dis);
    const g2 = await api.cargarGasto(ids.fondo, ids.obra, s.dis);
    ids.gasto = g1.body.gasto.id;
    ids.rechazado = g2.body.gasto.id;
    await api.aprobar(ids.gasto);
    await api.rechazar(ids.rechazado, 'Duplicado');
    const r = await api.reintegrar(ids.fondo, ids.obra, [ids.gasto]);
    if (r.status !== 201) throw new Error(JSON.stringify(r.body));
    ids.reintegro = r.body.reintegro.id;
  });
  afterAll(() => ctx?.cerrar());

  /** Lecturas: quién recibe 200 y qué reciben los demás. */
  const rutas = (): {
    ruta: string;
    ok: string[];
    no: Record<string, number>;
  }[] => [
    {
      ruta: '/caja-chica',
      ok: ['adm', 'arq', 'dis', 'otro'],
      no: {},
    },
    {
      ruta: '/caja-chica/pendientes',
      ok: ['adm', 'arq', 'dis', 'otro'],
      no: {},
    },
    {
      ruta: '/caja-chica/responsables-posibles',
      ok: ['adm'],
      no: { arq: 403, dis: 403, otro: 403 },
    },
    {
      ruta: `/obras/${ids.obra}/caja-chica`,
      ok: ['adm', 'arq', 'dis'],
      no: { otro: 404 },
    },
    {
      ruta: `/obras/${ids.obra}/caja-chica/rendicion.csv`,
      ok: ['adm', 'arq', 'dis'],
      no: { otro: 404 },
    },
    {
      ruta: `/caja-chica/fondos/${ids.fondo}/comprobante`,
      ok: ['adm', 'arq', 'dis'],
      no: { otro: 404 },
    },
    {
      ruta: `/caja-chica/ampliaciones/${ids.ampliacion}/comprobante`,
      ok: ['adm', 'arq', 'dis'],
      no: { otro: 404 },
    },
    {
      ruta: `/caja-chica/reintegros/${ids.reintegro}/comprobante`,
      ok: ['adm', 'arq', 'dis'],
      no: { otro: 404 },
    },
    {
      ruta: `/caja-chica/gastos/${ids.gasto}/recibo`,
      ok: ['adm', 'arq', 'dis'],
      no: { otro: 404 },
    },
  ];

  it('cada perfil recibe 200, 403 o 404; cliente, contacto, contratista y Sis, 403 en todo', async () => {
    const obtenido: Record<string, Record<string, number>> = {};
    const esperado: Record<string, Record<string, number>> = {};
    for (const r of rutas()) {
      obtenido[r.ruta] = {};
      esperado[r.ruta] = {
        ...Object.fromEntries(r.ok.map((p) => [p, 200])),
        ...r.no,
        cliente: 403,
        contacto: 403,
        contratista: 403,
        sis: 403,
      };
      for (const p of Object.keys(esperado[r.ruta]))
        obtenido[r.ruta][p] = (await api.get(r.ruta, s[p])).status;
    }
    expect(obtenido).toEqual(esperado);
  });

  it('el Diseñador que no es responsable recibe listas vacías; el responsable, solo lo suyo', async () => {
    expect((await api.get('/caja-chica', s.otro)).body).toEqual([]);
    expect((await api.get('/caja-chica/pendientes', s.otro)).body).toEqual([]);
    expect((await api.get('/caja-chica/pendientes', s.dis)).body).toEqual([]);
    const suya = await api.get('/caja-chica', s.dis);
    expect(suya.body.map((x: { id: string }) => x.id)).toEqual([ids.fondo]);
  });

  it('escrituras: cliente, contacto, contratista y Sis 403; otro Diseñador 404 en lo del fondo', async () => {
    const cuerpoGasto = {
      id: randomUUID(),
      concepto: 'x',
      monto: '1.00',
      fecha: diaArgentina(),
      proveedor: 'x',
      reciboId: randomUUID(),
    };
    const escrituras: [string, object][] = [
      [`/caja-chica/fondos/${ids.fondo}/gastos`, cuerpoGasto],
      [`/caja-chica/gastos/${ids.rechazado}/aprobar`, { version: 1 }],
      [
        `/caja-chica/gastos/${ids.rechazado}/rechazar`,
        { version: 1, motivo: 'x' },
      ],
      [
        `/caja-chica/fondos/${ids.fondo}/reintegros`,
        {
          id: randomUUID(),
          gastoIds: [ids.gasto],
          medio: 'EFECTIVO',
          fecha: diaArgentina(),
          comprobanteId: randomUUID(),
        },
      ],
    ];
    for (const p of ['cliente', 'contacto', 'contratista', 'sis'])
      for (const [ruta, cuerpo] of escrituras)
        expect(
          (await api.post(ruta, cuerpo, s[p])).status,
          `${p} ${ruta}`,
        ).toBe(403);
    expect(
      (await api.post(escrituras[0][0], escrituras[0][1], s.otro)).status,
    ).toBe(404);
  });

  it('las respuestas no traen datos del cliente ni del presupuesto (H11, regla 2)', async () => {
    const cliente = await ctx.prisma.cliente.findUniqueOrThrow({
      where: { id: clienteId },
    });
    for (const p of ['adm', 'arq', 'dis'])
      for (const r of rutas().filter(
        (x) =>
          x.ok.includes(p) &&
          !x.ruta.endsWith('comprobante') &&
          !x.ruta.endsWith('recibo') &&
          !x.ruta.endsWith('.csv'),
      )) {
        const res = await api.get(r.ruta, s[p]);
        const k = claves(res.body);
        for (const c of DEL_CLIENTE)
          expect(k.has(c), `${p} ${r.ruta}: ${c}`).toBe(false);
        const texto = JSON.stringify(res.body);
        expect(texto.includes(clienteId), `${p} ${r.ruta}`).toBe(false);
        expect(texto.includes(clienteEmail), `${p} ${r.ruta}`).toBe(false);
        expect(texto.includes(cliente.nombre), `${p} ${r.ruta}`).toBe(false);
      }
  });

  it('los recibos y comprobantes van en la carpeta caja-chica-<obraId>, fuera de la del cliente (H12, regla 2)', async () => {
    const archivos = ctx.app.get(ArchivosService);
    for (const entidad of [ENTIDAD_RECIBO, ENTIDAD_COMPROBANTE_CAJA]) {
      const carpeta = await archivos.carpetaDe(entidad, ids.obra);
      expect(carpeta).toBe(`caja-chica-${ids.obra}`);
      expect(carpeta).not.toBe(carpetaDeCliente(clienteId));
    }
    // Y el cliente no descarga los archivos por la ruta general.
    const gasto = await ctx.prisma.gastoCajaChica.findUniqueOrThrow({
      where: { id: ids.gasto },
    });
    const r = await api.get(`/archivos/${gasto.reciboArchivoId}`, s.cliente);
    expect([403, 404]).toContain(r.status);
  });

  it('cada acción deja una fila de auditoría con entidad, id y obra (Const. IV)', async () => {
    const filas = await ctx.prisma.registroAuditoria.findMany({
      where: { obraId: ids.obra, accion: { startsWith: 'CAJA_CHICA_' } },
    });
    const por = (accion: string) => filas.filter((f) => f.accion === accion);
    const esperado: [string, string, string][] = [
      ['CAJA_CHICA_FONDO_ASIGNADO', 'fondo-caja-chica', ids.fondo],
      ['CAJA_CHICA_RESPONSABLE_CAMBIADO', 'fondo-caja-chica', ids.fondo],
      ['CAJA_CHICA_FONDO_AMPLIADO', 'ampliacion-caja-chica', ids.ampliacion],
      ['CAJA_CHICA_GASTO_APROBADO', 'gasto-caja-chica', ids.gasto],
      ['CAJA_CHICA_GASTO_RECHAZADO', 'gasto-caja-chica', ids.rechazado],
      [
        'CAJA_CHICA_REINTEGRO_REGISTRADO',
        'reintegro-caja-chica',
        ids.reintegro,
      ],
    ];
    for (const [accion, entidad, entidadId] of esperado) {
      expect(por(accion), accion).toHaveLength(1);
      expect(por(accion)[0]).toMatchObject({ entidad, entidadId });
    }
    expect(
      new Set(por('CAJA_CHICA_GASTO_CARGADO').map((f) => f.entidadId)),
    ).toEqual(new Set([ids.gasto, ids.rechazado]));
  });
});
