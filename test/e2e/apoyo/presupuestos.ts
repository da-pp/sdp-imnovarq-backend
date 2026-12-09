// Apoyo de los e2e de la spec 003: arma catálogo y presupuestos por la API,
// como lo haría la Arquitecta. Contrato en el plan 003 §6.
import { randomUUID } from 'node:crypto';
import type { Contexto } from './app-de-prueba.js';
import { crearCliente } from './datos.js';
import type { Sesion } from './sesion.js';

const API = '/api/v1';

export const DIA = 24 * 3_600_000;

/** Recorre una respuesta y devuelve las claves que no deberían estar. */
export function clavesProhibidas(
  valor: unknown,
  prohibidas = /^(costo|costoMo|costoMat|margen|margenPct|precioMo|precioMat|precioUnitario|porRubro|porAmbiente)$/,
  ruta = '',
): string[] {
  if (Array.isArray(valor))
    return valor.flatMap((v, i) =>
      clavesProhibidas(v, prohibidas, `${ruta}[${i}]`),
    );
  if (valor && typeof valor === 'object')
    return Object.entries(valor).flatMap(([k, v]) => [
      ...(prohibidas.test(k) ? [`${ruta}.${k}`] : []),
      ...clavesProhibidas(v, prohibidas, `${ruta}.${k}`),
    ]);
  return [];
}

export function apiPresupuestos(ctx: Contexto, arq: Sesion) {
  const post = (ruta: string, datos: object = {}) =>
    ctx.http().post(`${API}${ruta}`).set(arq.auth).send(datos);
  const patch = (ruta: string, datos: object) =>
    ctx.http().patch(`${API}${ruta}`).set(arq.auth).send(datos);
  const put = (ruta: string, datos: object) =>
    ctx.http().put(`${API}${ruta}`).set(arq.auth).send(datos);
  const get = (ruta: string) => ctx.http().get(`${API}${ruta}`).set(arq.auth);
  const del = (ruta: string) =>
    ctx.http().delete(`${API}${ruta}`).set(arq.auth);

  async function rubro(datos: Record<string, unknown> = {}) {
    const res = await post('/rubros', {
      nombre: `Rubro ${randomUUID().slice(0, 8)}`,
      etapaDefecto: 'Terminaciones',
      ...datos,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string; nombre: string };
  }

  async function itemCatalogo(datos: Record<string, unknown> = {}) {
    const rubroId = (datos.rubroId as string) ?? (await rubro()).id;
    const res = await post('/items-catalogo', {
      descripcion: 'Pintura látex interior',
      unidad: 'm²',
      costoMo: '100.00',
      precioMo: '150.00',
      costoMat: '50.00',
      precioMat: '80.00',
      ...datos,
      rubroId,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string; rubroId: string; precioMo: string };
  }

  /** Presupuesto en Borrador, por defecto de obra y desde blanco. */
  async function crear(datos: Record<string, unknown> = {}) {
    const clienteId =
      (datos.clienteId as string) ?? (await crearCliente(ctx)).id;
    const res = await post('/presupuestos', {
      tipo: 'OBRA',
      objeto: 'Reforma integral baño y cocina',
      direccion: 'Av. Siempre Viva 742, CABA',
      origen: { tipo: 'BLANCO' },
      ...datos,
      clienteId,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Record<string, any> & { id: string };
  }

  async function ambiente(presupuestoId: string, nombre = 'Baño') {
    const res = await post(`/presupuestos/${presupuestoId}/ambientes`, {
      nombre,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as { id: string };
  }

  async function item(
    presupuestoId: string,
    ambienteId: string,
    datos: Record<string, unknown>,
  ) {
    const res = await post(
      `/presupuestos/${presupuestoId}/ambientes/${ambienteId}/items`,
      datos,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Record<string, any> & { id: string };
  }

  async function partida(
    presupuestoId: string,
    datos: Record<string, unknown> = {},
  ) {
    const res = await post(`/presupuestos/${presupuestoId}/partidas`, {
      titulo: 'Provisión de muebles para cocina',
      vinietas: ['Melamina blanca 18 mm'],
      incluye: ['Herrajes'],
      noIncluye: ['Mesada'],
      costo: '700.00',
      precio: '1000.00',
      ...datos,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body as Record<string, any> & { id: string };
  }

  /** Plan de cuotas completo (reemplaza el anterior). */
  const plan = (presupuestoId: string, cuotas: object[]) =>
    put(`/presupuestos/${presupuestoId}/cuotas`, { cuotas });

  /** Seña del 100 % al aceptar: el plan más simple que suma el total. */
  const planSimple = (presupuestoId: string) =>
    plan(presupuestoId, [
      { numero: 1, porcentaje: '100', disparadorTipo: 'AL_ACEPTAR' },
    ]);

  /** Obra de $1.000 (1 ítem libre) lista para enviar. */
  async function obraLista(datos: Record<string, unknown> = {}) {
    const p = await crear(datos);
    const amb = await ambiente(p.id);
    const r = await rubro();
    await item(p.id, amb.id, {
      rubroId: r.id,
      descripcion: 'Demolición de revestimientos',
      unidad: 'm²',
      cantidad: '10',
      costoMo: '60.00',
      precioMo: '100.00',
      costoMat: '0',
      precioMat: '0',
    });
    expect((await planSimple(p.id)).status).toBe(200);
    return p;
  }

  /** Encargo con tres partidas ($1.000, $2.000 y $3.000) listo para enviar. */
  async function encargoListo(datos: Record<string, unknown> = {}) {
    const p = await crear({ tipo: 'ENCARGO', ...datos });
    const partidas = [];
    for (const [titulo, precio] of [
      ['Cocina', '1000.00'],
      ['Placares', '2000.00'],
      ['Traslado e instalación', '3000.00'],
    ])
      partidas.push(await partida(p.id, { titulo, precio, costo: '1.00' }));
    expect(
      (
        await plan(p.id, [
          { numero: 1, porcentaje: '70', disparadorTipo: 'AL_ACEPTAR' },
          {
            numero: 2,
            porcentaje: '30',
            disparadorTipo: 'HITO_EVENTO',
            disparadorValor: { hito: 'Contra entrega' },
          },
        ])
      ).status,
    ).toBe(200);
    return { ...p, partidas };
  }

  /** Envía y devuelve el token del link (sale del email al cliente). */
  async function enviar(presupuestoId: string) {
    const res = await post(`/presupuestos/${presupuestoId}/enviar`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const link = res.body.link as string;
    return { res, link, token: link.split('/p/')[1] };
  }

  const publico = {
    ver: (token: string, cabeceras: Record<string, string> = {}) =>
      ctx.http().get(`${API}/publico/presupuestos/${token}`).set(cabeceras),
    aceptar: (
      token: string,
      datos: object = { aceptaTerminos: true },
      cabeceras: Record<string, string> = {},
    ) =>
      ctx
        .http()
        .post(`${API}/publico/presupuestos/${token}/aceptar`)
        .set({ 'User-Agent': 'Navegador de prueba/1.0', ...cabeceras })
        .send(datos),
    pedirCambios: (
      token: string,
      comentario: string,
      cabeceras: Record<string, string> = {},
    ) =>
      ctx
        .http()
        .post(`${API}/publico/presupuestos/${token}/pedir-cambios`)
        .set(cabeceras)
        .send({ comentario }),
    pdf: (token: string) =>
      ctx
        .http()
        .get(`${API}/publico/presupuestos/${token}/pdf`)
        .buffer(true)
        .parse((res, fin) => {
          const partes: Buffer[] = [];
          res.on('data', (c: Buffer) => partes.push(c));
          res.on('end', () => fin(null, Buffer.concat(partes)));
        }),
  };

  return {
    post,
    patch,
    put,
    get,
    del,
    rubro,
    itemCatalogo,
    crear,
    ambiente,
    item,
    partida,
    plan,
    planSimple,
    obraLista,
    encargoListo,
    enviar,
    publico,
  };
}

/** Eventos del outbox con su tópico (plan 003 §6): pendientes, en dead letters o ya entregados. */
export async function eventosOutbox(ctx: Contexto, topic: string) {
  const filas = await ctx.prisma.$queryRawUnsafe<{ payload: unknown }[]>(
    `SELECT payload FROM nest_outbox.messages WHERE topic = $1
     UNION ALL
     SELECT payload FROM nest_outbox.dead_letters WHERE topic = $1`,
    topic,
  );
  return [
    ...filas.map((f) => f.payload),
    ...ctx.publicados.filter((m) => m.topic === topic).map((m) => m.payload),
  ] as Record<string, unknown>[];
}

/** Contacto adicional con cuenta, vinculado a la ficha (002/RF-8). */
export async function crearContacto(
  ctx: Contexto,
  clienteId: string,
  permiso: 'COMPLETO' | 'SOLO_LECTURA',
  estado: 'ACTIVO' | 'REVOCADO' = 'ACTIVO',
) {
  const { crearUsuario } = await import('./datos.js');
  const usuario = await crearUsuario(ctx, { perfil: 'CONTACTO' });
  await ctx.prisma.contactoAdicional.create({
    data: {
      usuarioId: usuario.id,
      clienteId,
      permiso,
      estado,
      revocadoEn: estado === 'REVOCADO' ? new Date() : null,
      // La revocación registra quién la hizo (CHECK de la 002); basta un usuario real.
      revocadoPorId: estado === 'REVOCADO' ? usuario.id : null,
    },
  });
  return usuario;
}
