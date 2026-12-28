// Spec 010, T015: qué ve cada perfil de legajos, credenciales y pagos a
// contratistas (plan §6.5, CA-1.7, CA-5.2) y que los datos sensibles (DNI,
// CUIT, CBU, alias, fecha de nacimiento y el token del QR) no lleguen a
// respuestas de quien no los ve, a la auditoría (CBU enmascarado), al outbox,
// a los datos de los emails ni a los logs (regla 5, RNF).
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { MockInstance } from 'vitest';
import { cuitValido } from '../../src/common/validacion/documento.js';
import { cbuValido } from '../../src/common/validacion/cbu.js';
import {
  type Contexto,
  crearAppDePrueba,
  esperarA,
} from './apoyo/app-de-prueba.js';
import { crearUsuario } from './apoyo/datos.js';
import { apiLegajos } from './apoyo/legajos.js';
import { apiPagosContratistas } from './apoyo/pagos-contratistas.js';
import { crearContacto } from './apoyo/presupuestos.js';
import { iniciarSesion, type Sesion, sesionComo } from './apoyo/sesion.js';
import { apiTareas } from './apoyo/tareas.js';

const azar = (n: number) =>
  Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');

/** Dígito verificador de un bloque de CBU (mismo cálculo que la validación). */
const verificadorCbu = (digitos: string, pesos: number[]) =>
  (10 - (pesos.reduce((s, p, i) => s + p * Number(digitos[i]), 0) % 10)) % 10;

/** CBU válido al azar (bloques de 8 y 14 con sus verificadores). */
function cbuAlAzar(): string {
  const b1 = `9${azar(6)}`;
  const b2 = `9${azar(12)}`;
  return `${b1}${verificadorCbu(b1, [7, 1, 3, 9, 7, 1, 3])}${b2}${verificadorCbu(
    b2,
    [3, 9, 7, 1, 3, 9, 7, 1, 3, 9, 7, 1, 3],
  )}`;
}

/** DNI y CUIT al azar que se corresponden (módulo 11). */
function dniYCuit(): { dni: string; cuit: string } {
  for (;;) {
    const dni = `9${azar(7)}`;
    const base = `20${dni}`;
    const suma = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce(
      (s, p, i) => s + p * Number(base[i]),
      0,
    );
    const resto = 11 - (suma % 11);
    const dv = resto === 11 ? 0 : resto;
    if (dv !== 10) return { dni, cuit: `${base}${dv}` };
  }
}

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

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Texto sin uuids: un DNI de 8 dígitos podría coincidir con un trozo de uno. */
const sinIds = (v: unknown) =>
  (typeof v === 'string' ? v : (JSON.stringify(v) ?? '')).replace(UUID, '');

/** Claves sensibles que no van a quien no las ve (plan §6.5). */
const SENSIBLES = [
  'dni',
  'cuit',
  'cbu',
  'alias',
  'aliasCbu',
  'fechaNacimiento',
  'cbuAnterior',
  'cbuNuevo',
  'aliasAnterior',
  'aliasNuevo',
  'cuenta',
  'cuentaDestino',
  'cbuDestino',
  'aliasDestino',
];
/** Claves internas del token: no van a nadie. */
const DEL_TOKEN = ['token', 'tokenHash', 'tokenCifrado'];

describe('Visibilidad de legajos, credenciales y pagos (regla 5, CA-1.7, CA-5.2)', () => {
  let ctx: Contexto;
  let arq: Sesion;
  let adm: Sesion;
  let sis: Sesion;
  let dis: Sesion;
  let otro: Sesion;
  let titular: Sesion;
  let cliente: Sesion;
  let contacto: Sesion;
  let leg: ReturnType<typeof apiLegajos>;
  let pagos: ReturnType<typeof apiPagosContratistas>;
  let tareas: ReturnType<typeof apiTareas>;
  const espias: MockInstance[] = [];
  const inicio = new Date();

  const { dni: DNI, cuit: CUIT } = dniYCuit();
  const DNI_AYUDANTE = `8${azar(7)}`;
  const CBU = cbuAlAzar();
  const CBU_NUEVO = cbuAlAzar();
  const ALIAS = `vis.${azar(8)}`;
  const NACIMIENTO = '1961-02-17';
  let TOKEN = '';
  const valores = () => [
    DNI,
    CUIT,
    DNI_AYUDANTE,
    CBU,
    CBU_NUEVO,
    ALIAS,
    NACIMIENTO,
    TOKEN,
  ];

  const ids = {
    obra: '',
    tarea: '',
    legajo: '',
    legajoOtro: '',
    ayudante: '',
    documento: '',
    cambio: '',
    pago: '',
    anticipo: '',
  };

  beforeAll(async () => {
    // Espía de todo lo que se loguea mientras corre el archivo (la app de
    // prueba no imprime, pero las llamadas al Logger quedan registradas).
    for (const m of [
      'log',
      'warn',
      'error',
      'debug',
      'verbose',
      'fatal',
    ] as const)
      espias.push(vi.spyOn(Logger.prototype, m), vi.spyOn(Logger, m));
    for (const m of ['log', 'info', 'warn', 'error', 'debug'] as const)
      espias.push(vi.spyOn(console, m));

    expect(cuitValido(CUIT) && cbuValido(CBU) && cbuValido(CBU_NUEVO)).toBe(
      true,
    );
    ctx = await crearAppDePrueba();
    arq = await sesionComo(ctx, 'ARQUITECTA');
    adm = await sesionComo(ctx, 'ADMINISTRACION');
    sis = await sesionComo(ctx, 'SISTEMA');
    leg = apiLegajos(ctx);
    pagos = apiPagosContratistas(ctx, adm);
    tareas = apiTareas(ctx, arq, adm);

    // Una tarea aprobada con calificación (CA-5.2) del titular.
    const o = await tareas.obraEnRevision();
    const aprobada = await tareas.accion(o.tareaId, 'aprobar', arq, {
      publicar: [o.fotoIds[0]],
      calificacion: tareas.calificacion,
    });
    expect(aprobada.status, JSON.stringify(aprobada.body)).toBe(200);
    titular = o.contratista;
    cliente = o.cliente;
    contacto = await iniciarSesion(
      ctx,
      (await crearContacto(ctx, o.obra.clienteId, 'COMPLETO')).email,
    );
    ids.obra = o.obra.id;
    ids.tarea = o.tareaId;
    ids.legajo = (await leg.legajoDe(titular.usuarioId)).id;

    // Administración carga los datos sensibles, la foto, un documento y un ayudante.
    const fotoId = await leg.subirFoto(ids.legajo, adm);
    const e = await leg.editar(
      ids.legajo,
      { dni: DNI, cuit: CUIT, cbu: CBU, fechaNacimiento: NACIMIENTO, fotoId },
      adm,
    );
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    const d = await leg.cargarDocumento(ids.legajo, adm, { tipo: 'ART' });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    ids.documento = d.body.documentos.find(
      (x: { tipo: string }) => x.tipo === 'ART',
    ).id;
    const a = await leg.post(
      `/legajos/${ids.legajo}/ayudantes`,
      { id: randomUUID(), nombre: 'Ayudante Visible', dni: DNI_AYUDANTE },
      adm,
    );
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    ids.ayudante = a.body.id;
    // Un CBU inválido: el 400 nombra el campo sin repetir el valor.
    const invalido = `${CBU.slice(0, 21)}${(Number(CBU[21]) + 1) % 10}`;
    const malo = await leg.editar(ids.legajo, { cbu: invalido }, adm);
    expect(malo.status).toBe(400);
    expect(JSON.stringify(malo.body)).not.toContain(invalido);

    // El titular pide el cambio de CBU y alias; Administración lo confirma.
    const p = await leg.post(
      '/mi-legajo/cambios-cbu',
      { id: randomUUID(), cbu: CBU_NUEVO, alias: ALIAS },
      titular,
    );
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    ids.cambio = p.body.id;
    const ok = await leg.post(`/cambios-cbu/${ids.cambio}/confirmar`, {}, adm);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);

    // Anticipo y pago por transferencia (copia la cuenta confirmada).
    ids.anticipo = (
      await pagos.anticipo({
        contratistaId: titular.usuarioId,
        obraId: ids.obra,
        monto: '100.00',
      })
    ).id;
    const pago = await pagos.pagar(
      pagos.cuerpoPago({
        contratistaId: titular.usuarioId,
        tareaIds: [ids.tarea],
        comprobanteId: await pagos.subirComprobante(titular.usuarioId),
      }),
    );
    expect(pago.status, JSON.stringify(pago.body)).toBe(201);
    ids.pago = pago.body.id;

    // Credencial del titular (se emite al primer uso) y su token.
    const cred = await leg.get('/mi-credencial', titular);
    expect(cred.status, JSON.stringify(cred.body)).toBe(200);
    TOKEN = String(cred.body.titular.url).split('/c/')[1];
    expect(TOKEN.length).toBeGreaterThan(10);

    // Otro contratista y un diseñador, cada uno con su legajo.
    const u = await crearUsuario(ctx, { perfil: 'CONTRATISTA' });
    otro = await iniciarSesion(ctx, u.email);
    ids.legajoOtro = (await leg.legajoDe(u.id)).id;
    dis = await sesionComo(ctx, 'DISENADOR');

    // Los avisos por email ya salieron (outbox → notificador).
    const n = ctx.dobles.notificador;
    await esperarA(
      async () =>
        n.enviados.some((m) => m.tipo === 'CAMBIO_CBU_PENDIENTE') &&
        n.enviados.some((m) => m.tipo === 'CAMBIO_CBU_CONFIRMADO') &&
        n.de(titular.email, 'PAGO_CONTRATISTA_REGISTRADO').length > 0,
      { timeoutMs: 15_000 },
    );
  }, 180_000);

  afterAll(async () => {
    for (const e of espias) e.mockRestore();
    await ctx?.cerrar();
  });

  /** Rutas de lectura del módulo, con el estado que espera cada perfil (plan §6.5). */
  type Ruta = {
    ruta: string;
    ok: string[];
    no: Record<string, number>;
    binario?: boolean;
  };
  const rutas = (): Ruta[] => [
    {
      ruta: '/legajos',
      ok: ['adm', 'arq'],
      no: { titular: 403, otro: 403, dis: 403 },
    },
    {
      ruta: `/legajos/${ids.legajo}`,
      ok: ['adm', 'arq', 'titular'],
      no: { otro: 404, dis: 404 },
    },
    {
      ruta: `/legajos/${ids.legajo}/foto`,
      ok: ['adm', 'arq', 'titular'],
      no: { otro: 404, dis: 404 },
      binario: true,
    },
    {
      ruta: `/legajos/${ids.legajo}/documentos/${ids.documento}/archivo`,
      ok: ['adm', 'titular'],
      no: { arq: 403, otro: 404, dis: 404 },
      binario: true,
    },
    {
      ruta: `/legajos/${ids.legajo}/credenciales`,
      // El titular ve las suyas, con DNI y URL (plan §6.5, "Contratista").
      ok: ['adm', 'arq', 'titular'],
      no: { otro: 404, dis: 403 },
    },
    {
      ruta: '/mi-legajo',
      ok: ['titular', 'otro', 'dis'],
      no: { adm: 403, arq: 403 },
    },
    {
      ruta: '/mi-credencial',
      ok: ['titular', 'otro'],
      no: { adm: 403, arq: 403, dis: 403 },
    },
    {
      ruta: '/cambios-cbu',
      ok: ['adm'],
      no: { arq: 403, titular: 403, otro: 403, dis: 403 },
    },
    {
      ruta: '/pagos-contratistas/a-pagar',
      ok: ['adm'],
      no: { arq: 403, titular: 403, otro: 403, dis: 403 },
    },
    {
      ruta: `/pagos-contratistas?contratistaId=${titular.usuarioId}`,
      ok: ['adm', 'arq'],
      no: { titular: 403, otro: 403, dis: 403 },
    },
    {
      ruta: `/pagos-contratistas/${ids.pago}`,
      ok: ['adm', 'arq'],
      no: { titular: 403, otro: 403, dis: 403 },
    },
    {
      ruta: `/pagos-contratistas/${ids.pago}/comprobante`,
      ok: ['adm', 'arq', 'titular'],
      no: { otro: 404, dis: 403 },
      binario: true,
    },
    {
      ruta: `/anticipos?contratistaId=${titular.usuarioId}`,
      ok: ['adm', 'arq'],
      no: { titular: 403, otro: 403, dis: 403 },
    },
    {
      ruta: `/anticipos/${ids.anticipo}/comprobante`,
      ok: ['adm', 'arq', 'titular'],
      no: { otro: 404, dis: 403 },
      binario: true,
    },
    {
      ruta: '/mis-cobros',
      ok: ['titular', 'otro'],
      no: { adm: 403, arq: 403, dis: 403 },
    },
  ];

  const sesiones = () =>
    ({ adm, arq, titular, otro, dis, cliente, contacto, sis }) as Record<
      string,
      Sesion
    >;

  it('cada perfil recibe 200, 403 o 404 según el plan; cliente, contacto y Sis, 403 en todo', async () => {
    const s = sesiones();
    const obtenido: Record<string, Record<string, number>> = {};
    const esperado: Record<string, Record<string, number>> = {};
    for (const r of rutas()) {
      obtenido[r.ruta] = {};
      esperado[r.ruta] = {
        ...Object.fromEntries(r.ok.map((p) => [p, 200])),
        ...r.no,
        cliente: 403,
        contacto: 403,
        sis: 403,
      };
      for (const p of Object.keys(esperado[r.ruta]))
        obtenido[r.ruta][p] = (await leg.get(r.ruta, s[p])).status;
    }
    expect(obtenido).toEqual(esperado);
  });

  it('Arquitecta: sin claves ni valores sensibles a cualquier profundidad, con la calificación (CA-1.7, CA-5.2)', async () => {
    for (const r of rutas().filter((x) => x.ok.includes('arq') && !x.binario)) {
      const res = await leg.get(r.ruta, arq);
      expect(res.status, r.ruta).toBe(200);
      const k = claves(res.body);
      for (const c of [...SENSIBLES, ...DEL_TOKEN, 'url'])
        expect(k.has(c), `${r.ruta}: ${c}`).toBe(false);
      const texto = sinIds(res.body);
      for (const v of valores())
        expect(texto.includes(v), `${r.ruta}: ${v}`).toBe(false);
    }
    const l = await leg.get(`/legajos/${ids.legajo}`, arq);
    expect(l.body.calificacion).toBe('4.0');
    expect(l.body.ayudantes).toEqual([
      expect.objectContaining({ id: ids.ayudante, nombre: 'Ayudante Visible' }),
    ]);
    expect(l.body.documentos.length).toBeGreaterThan(0);
    // En la lista también va sin sensibles.
    const lista = await leg.get(
      `/legajos?pendientes=false&q=${encodeURIComponent('Apellido')}`,
      arq,
    );
    expect(lista.status).toBe(200);
    for (const c of SENSIBLES) expect(claves(lista.body).has(c), c).toBe(false);
  });

  it('Administración y titular: los datos completos, sin la calificación (CA-5.2)', async () => {
    const deAdm = await leg.get(`/legajos/${ids.legajo}`, adm);
    const propio = await leg.get('/mi-legajo', titular);
    const porId = await leg.get(`/legajos/${ids.legajo}`, titular);
    for (const r of [deAdm, propio, porId]) {
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({
        dni: DNI,
        cuit: CUIT,
        cbu: CBU_NUEVO,
        alias: ALIAS,
        fechaNacimiento: NACIMIENTO,
      });
      expect(r.body.ayudantes[0].dni).toBe(DNI_AYUDANTE);
      expect(claves(r.body).has('calificacion')).toBe(false);
      for (const c of DEL_TOKEN) expect(claves(r.body).has(c), c).toBe(false);
    }
    // Administración ve la cuenta de destino del pago; la credencial con DNI y URL.
    const p = await leg.get(`/pagos-contratistas/${ids.pago}`, adm);
    expect(p.body.cuentaDestino).toEqual({ cbu: CBU_NUEVO, alias: ALIAS });
    const c = await leg.get(`/legajos/${ids.legajo}/credenciales`, adm);
    expect(sinIds(c.body)).toContain(DNI);
    for (const k of DEL_TOKEN) expect(claves(c.body).has(k), k).toBe(false);
    // Mis cobros: sin cuentas bancarias.
    const mc = await leg.get('/mis-cobros', titular);
    for (const k of SENSIBLES) expect(claves(mc.body).has(k), k).toBe(false);
  });

  it('otro contratista y el diseñador: lo suyo, nada del titular', async () => {
    for (const [s, ruta] of [
      [otro, '/mi-legajo'],
      [otro, '/mi-credencial'],
      [otro, '/mis-cobros'],
      [dis, '/mi-legajo'],
    ] as const) {
      const r = await leg.get(ruta, s);
      expect(r.status, ruta).toBe(200);
      const texto = sinIds(r.body);
      for (const v of valores().filter((x) => x !== NACIMIENTO))
        expect(texto.includes(v), `${ruta}: ${v}`).toBe(false);
      expect(texto).not.toContain(ids.legajo);
      expect(claves(r.body).has('calificacion')).toBe(false);
    }
    const mio = await leg.get('/mi-legajo', otro);
    expect(mio.body.id).toBe(ids.legajoOtro);
    const cobros = await leg.get('/mis-cobros', otro);
    expect(JSON.stringify(cobros.body)).not.toContain(ids.pago);
  });

  it('cliente: en la galería, del contratista solo nombre, apellido y foto; el público, solo la vista mínima', async () => {
    const g = await tareas.get(`/obras/${ids.obra}/galeria`, cliente);
    expect(g.status, JSON.stringify(g.body)).toBe(200);
    for (const f of g.body)
      expect(Object.keys(f.contratista).sort()).toEqual([
        'apellido',
        'id',
        'nombre',
        'tieneFoto',
      ]);
    for (const v of valores())
      expect(sinIds(g.body).includes(v), v).toBe(false);

    const pub = await ctx.http().get(`/api/v1/publico/credenciales/${TOKEN}`);
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    expect(Object.keys(pub.body).sort()).toEqual([
      'gremios',
      'habilitadoHoy',
      'nombre',
      'tieneFoto',
    ]);
    for (const v of valores())
      expect(sinIds(pub.body).includes(v), v).toBe(false);
  });

  it('auditoría: sin DNI, CUIT, alias, fecha de nacimiento ni token; el CBU solo enmascarado (regla 5)', async () => {
    const filas = await ctx.prisma.registroAuditoria.findMany({
      where: { fecha: { gte: inicio } },
    });
    const propias = [
      ids.legajo,
      ids.ayudante,
      ids.cambio,
      ids.pago,
      ids.anticipo,
    ];
    const nuestras = filas.filter(
      (f) =>
        propias.includes(f.entidadId ?? '') ||
        JSON.stringify(f.detalle ?? null).includes(ids.legajo),
    );
    expect(nuestras.map((f) => f.accion)).toEqual(
      expect.arrayContaining([
        'LEGAJO_EDITADO',
        'CBU_EDITADO',
        'AYUDANTE_ALTA',
        'CBU_CAMBIO_SOLICITADO',
        'CBU_CAMBIO_CONFIRMADO',
        'ANTICIPO_REGISTRADO',
        'PAGO_CONTRATISTA_REGISTRADO',
      ]),
    );
    const texto = filas.map((f) => sinIds(f.detalle)).join('\n');
    for (const v of valores())
      expect(texto.includes(v), `auditoría: ${v}`).toBe(false);
    expect(texto).toContain(`****${CBU_NUEVO.slice(-4)}`);
    expect(texto).toContain(`****${CBU.slice(-4)}`);
  });

  it('outbox: los payloads llevan ids, sin datos sensibles', async () => {
    const pendientes = await ctx.prisma.$queryRawUnsafe<{ p: string }[]>(
      `SELECT payload::text AS p FROM nest_outbox.messages
       UNION ALL SELECT payload::text FROM nest_outbox.dead_letters`,
    );
    const texto = [
      ...ctx.publicados.map((m) => sinIds(m.payload)),
      ...pendientes.map((x) => sinIds(x.p)),
    ].join('\n');
    expect(
      ctx.publicados.some((m) =>
        JSON.stringify(m.payload).includes(ids.cambio),
      ),
    ).toBe(true);
    for (const v of valores())
      expect(texto.includes(v), `outbox: ${v}`).toBe(false);
  });

  it('emails: los datos del notificador no llevan datos sensibles (CBU enmascarado)', () => {
    const enviados = ctx.dobles.notificador.enviados;
    const texto = enviados.map((m) => sinIds(m.datos)).join('\n');
    for (const v of valores())
      expect(texto.includes(v), `notificador: ${v}`).toBe(false);
    const pendiente = enviados.find(
      (m) =>
        m.tipo === 'CAMBIO_CBU_PENDIENTE' &&
        JSON.stringify(m.datos).includes(ids.cambio),
    );
    expect(JSON.stringify(pendiente?.datos)).toContain(
      `****${CBU_NUEVO.slice(-4)}`,
    );
  });

  it('logs: nada de lo que se loguea lleva datos sensibles ni el token', () => {
    const texto = espias
      .flatMap((e) => e.mock.calls)
      .map((args) => args.map((a) => sinIds(a)).join(' '))
      .join('\n');
    for (const v of valores())
      expect(texto.includes(v), `log: ${v}`).toBe(false);
  });
});
