// Apoyo de los e2e de la spec 009: tareas aceptadas con pedidos, compras y entregas.
import type { Contexto } from './app-de-prueba.js';
import { type Sesion } from './sesion.js';
import { apiCronograma, LUNES } from './cronograma.js';
import { apiTareas } from './tareas.js';

const API = '/api/v1';

export function apiMateriales(ctx: Contexto, arq: Sesion, adm: Sesion) {
  const t = apiTareas(ctx, arq, adm);
  const cron = apiCronograma(ctx, arq, adm);

  const patch = (ruta: string, cuerpo: object, s: Sesion = arq) =>
    ctx.http().patch(`${API}${ruta}`).set(s.auth).send(cuerpo);
  const put = (ruta: string, cuerpo: object, s: Sesion = arq) =>
    ctx.http().put(`${API}${ruta}`).set(s.auth).send(cuerpo);

  const pedido = (material: string, extra: object = {}) => ({
    id: crypto.randomUUID(),
    material,
    cantidad: '4',
    unidad: 'latas',
    fechaNecesaria: '2027-01-04',
    ...extra,
  });

  /** Tarea aceptada con dos pedidos (Látex y Rodillos), en Pedido. */
  async function obraConPedidos(
    pedidos = [pedido('Látex', { nota: 'Blanco mate' }), pedido('Rodillos')],
  ) {
    const o = await t.obraAsignada();
    const r = await t.accion(o.tareaId, 'aceptar', o.contratista, { pedidos });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return { ...o, pedidoIds: pedidos.map((p) => p.id) };
  }

  /** Como `obraConPedidos`, con pedidos armados a partir del primer día de la tarea. */
  async function obraConPedidosPara(
    armar: (inicio: string) => ReturnType<typeof pedido>[],
  ) {
    const o = await t.obraAsignada();
    // La tarea generada no tiene duración: se le da una para que tenga turnos.
    const g = await cron.aplicar(o.obra.id, [
      { tipo: 'inicioPrevisto', fecha: LUNES },
      { tipo: 'duracion', tareaId: o.tareaId, horas: '8' },
    ]);
    const inicio = g.tareas.find((x) => x.id === o.tareaId)!.inicio!;
    const pedidos = armar(inicio);
    const r = await t.accion(o.tareaId, 'aceptar', o.contratista, { pedidos });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return { ...o, inicio, pedidoIds: pedidos.map((p) => p.id) };
  }

  const versionPedido = async (id: string) =>
    (await ctx.prisma.pedidoMaterialTarea.findUniqueOrThrow({ where: { id } }))
      .version;
  const versionEntrega = async (id: string) =>
    (await ctx.prisma.entregaMaterial.findUniqueOrThrow({ where: { id } }))
      .version;

  async function aprobar(pedidoId: string, extra: object = {}) {
    const r = await t.post(`/materiales/pedidos/${pedidoId}/aprobar`, {
      version: await versionPedido(pedidoId),
      ...extra,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    return r.body;
  }

  /** Datos de la entrega por defecto: lunes 4/1/2027 de 9 a 12, recibe el contratista. */
  const entrega = (receptorUsuarioId: string, extra: object = {}) => ({
    fecha: '2027-01-04',
    desde: '09:00',
    hasta: '12:00',
    recibe: 'CONTRATISTA',
    receptorUsuarioId,
    ...extra,
  });

  function registrarCompra(obraId: string, cuerpo: object, s: Sesion = arq) {
    return t.post(
      `/obras/${obraId}/compras`,
      { id: crypto.randomUUID(), ...cuerpo },
      s,
    );
  }

  /**
   * Pedidos aprobados y comprados en una entrega en tránsito. Si paga el
   * cliente, antes configura su cuenta en esa moneda (012 H1), en cuenta
   * corriente y con los valores por defecto.
   */
  async function obraConCompra(
    extraCompra: { paga?: string; moneda?: string; [k: string]: unknown } = {},
    pedidos?: ReturnType<typeof pedido>[],
  ) {
    const o = await obraConPedidos(pedidos);
    for (const id of o.pedidoIds) await aprobar(id);
    if (extraCompra.paga === 'CLIENTE') {
      const cuenta = await put(
        `/obras/${o.obra.id}/cuenta-cliente/${extraCompra.moneda ?? 'ARS'}`,
        { modalidad: 'CUENTA_CORRIENTE', umbral: null, minimoReposicion: null },
      );
      expect(cuenta.status, JSON.stringify(cuenta.body)).toBe(201);
    }
    const r = await registrarCompra(o.obra.id, {
      pedidoIds: o.pedidoIds,
      proveedor: 'Pinturería Centro',
      monto: '125000.50',
      moneda: 'ARS',
      paga: 'ESTUDIO',
      entrega: entrega(o.contratista.usuarioId),
      ...extraCompra,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return {
      ...o,
      compraId: r.body.id as string,
      entregaId: r.body.entrega.id as string,
    };
  }

  async function recibir(entregaId: string, s: Sesion, cuerpo: object) {
    return t.post(
      `/materiales/entregas/${entregaId}/recibir`,
      { version: await versionEntrega(entregaId), ...cuerpo },
      s,
    );
  }

  /** Sube un archivo por tus con el id generado en el cliente y lo devuelve. */
  async function subirArchivo(
    entidad: string,
    entidadId: string,
    s: Sesion,
    contenido: Buffer,
    nombre: string,
    tipo: string,
  ) {
    const archivoId = crypto.randomUUID();
    await t.subirFoto(entidadId, s, contenido, {
      entidad,
      entidadId,
      nombre,
      tipo,
      archivoId,
    });
    return archivoId;
  }

  /** Sube una foto de recepción por tus y devuelve su id. */
  async function subirFotoEntrega(
    entregaId: string,
    s: Sesion,
    contenido?: Buffer,
  ) {
    return subirArchivo(
      'entrega-foto',
      entregaId,
      s,
      contenido ?? (await t.jpeg()),
      'recepcion.jpg',
      'image/jpeg',
    );
  }

  return {
    ...t,
    patch,
    put,
    pedido,
    obraConPedidos,
    obraConPedidosPara,
    versionPedido,
    versionEntrega,
    aprobar,
    entrega,
    registrarCompra,
    obraConCompra,
    recibir,
    subirArchivo,
    subirFotoEntrega,
  };
}
