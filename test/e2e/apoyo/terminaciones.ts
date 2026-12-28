// Apoyo de los e2e de la spec 013: catálogo del estudio (productos con fotos,
// ventas y sus pagos) y terminaciones (selecciones, elección, comentarios,
// compra, visitas de compras y lista de compras), todo por la API. Reutiliza
// las obras, contactos, descargas, auditoría y emails del apoyo de la 012.
import { randomUUID } from 'node:crypto';
import { BarridoTerminaciones } from '../../../src/modules/terminaciones/avisos/barrido.js';
import { type Contexto, esperarA } from './app-de-prueba.js';
import { apiGastosCliente } from './gastos-cliente.js';
import { apiLegajos, PDF } from './legajos.js';
import { type Sesion, sesionComo } from './sesion.js';

export { claves, textoPdf } from './gastos-cliente.js';

type SesionMinima = { auth: { Authorization: string } };

export const ENTIDAD_FOTO_PRODUCTO = 'catalogo-producto-foto';
export const ENTIDAD_FOTO_OPCION = 'terminaciones-opcion-foto';
export const ENTIDAD_COMPROBANTE_VENTA = 'catalogo-venta-comprobante';

export const RECIBO = /^REC-\d{4}-\d{4,}$/;
export const nroRecibo = (numero: string) => Number(numero.split('-')[2]);

const HORA = 3_600_000;
export const DIA = 24 * HORA;

export type Categoria =
  'BANO' | 'COCINA' | 'ILUMINACION' | 'ACCESORIOS' | 'REVESTIMIENTOS';

export type CuerpoProducto = {
  id?: string;
  nombre?: string;
  descripcion?: string | null;
  categoria?: Categoria;
  medidas?: string | null;
  precioVenta?: string;
  costo?: string;
  proveedor?: string;
};

export type CuerpoOpcion = {
  id?: string;
  titulo?: string;
  fotoId?: string;
  link?: string;
  precioOrientativo?: string;
  medidas?: string;
  notas?: string;
  recomendada?: boolean;
  productoId?: string;
  cantidad?: string;
};

export type CuerpoSeleccion = {
  id?: string;
  ubicacion?: string;
  titulo?: string;
  descripcion?: string;
  fechaLimite?: string;
  opciones?: CuerpoOpcion[];
};

export type CuerpoVisita = {
  id?: string;
  inicio?: string;
  duracionMin?: number;
  lugar?: string;
  lista?: string[];
};

export function apiTerminaciones(ctx: Contexto, arq: Sesion, adm: Sesion) {
  const g = apiGastosCliente(ctx, arq, adm);
  const { get, post, patch } = apiLegajos(ctx);
  const legajos = apiLegajos(ctx);
  const del = (ruta: string, s: SesionMinima) =>
    ctx.http().delete(`/api/v1${ruta}`).set(s.auth);

  const exigir = <T>(
    r: { status: number; body: unknown },
    status: number,
    que: string,
  ) => {
    if (r.status !== status)
      throw new Error(`${que}: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body as T;
  };

  /** Día en Argentina según el reloj de la app (RelojFalso), corrido `dias`. */
  function hoy(dias = 0): string {
    const dia = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Argentina/Buenos_Aires',
    }).format(ctx.dobles.reloj.ahora());
    const d = new Date(`${dia}T00:00:00Z`);
    return new Date(d.getTime() + dias * DIA).toISOString().slice(0, 10);
  }

  /** Instante según el reloj de la app, corrido `ms`. */
  const ahoraMas = (ms: number) =>
    new Date(ctx.dobles.reloj.ahora().getTime() + ms);

  /**
   * Obra Pendiente de inicio con su titular. Espera a que terminen los efectos
   * asíncronos de la aceptación y la seña (PDF archivado, outbox vacío y el
   * presupuesto quieto): si no, mueven `actualizadoEn` del presupuesto en
   * medio de los tests que lo comparan antes y después (regla 3).
   */
  async function obraConCliente() {
    const o = await g.obraConCliente();
    const marca = async () => {
      const p = await ctx.prisma.presupuesto.findUnique({
        where: { id: o.presupuesto.id },
        select: { pdfKey: true, updatedAt: true },
      });
      const [{ n }] = await ctx.prisma.$queryRawUnsafe<{ n: number }[]>(
        'SELECT count(*)::int AS n FROM nest_outbox.messages',
      );
      return p?.pdfKey && n === 0 ? p.updatedAt.getTime() : null;
    };
    await esperarA(
      async () => {
        const antes = await marca();
        await new Promise((ok) => setTimeout(ok, 250));
        return antes !== null && antes === (await marca());
      },
      { timeoutMs: 10_000 },
    ).catch(() => undefined); // Un mensaje ajeno que reintenta no traba el test.
    return o;
  }

  /** Obra Pendiente de inicio con su Diseñador asignado (como `apoyo/diseno.ts`). */
  async function obraConDisenador() {
    const o = await obraConCliente();
    const dis = await sesionComo(ctx, 'DISENADOR');
    await ctx.prisma.obra.update({
      where: { id: o.obra.id },
      data: { disenadorId: dis.usuarioId, tieneDiseno: true },
    });
    return { ...o, dis };
  }

  // ---------------------------------------------------------------- productos

  const cuerpoProducto = (d: CuerpoProducto = {}) => ({
    id: randomUUID(),
    nombre: `Grifería monocomando ${randomUUID().slice(0, 6)}`,
    descripcion: 'Cromo, cartucho cerámico',
    categoria: 'BANO' as Categoria,
    medidas: '30 x 20 cm',
    precioVenta: '150000.00',
    costo: '90000.00',
    proveedor: 'Sanitarios del Sur',
    ...d,
  });

  /** POST /catalogo-estudio/productos. */
  const crearProducto = (d: CuerpoProducto = {}, s: SesionMinima = arq) =>
    post('/catalogo-estudio/productos', cuerpoProducto(d), s);

  /** Como `crearProducto`, exigiendo 201; devuelve el producto. */
  async function producto(d: CuerpoProducto = {}) {
    return exigir<Producto>(await crearProducto(d), 201, 'producto');
  }

  const versionProducto = async (id: string) =>
    (await ctx.prisma.productoCatalogo.findUniqueOrThrow({ where: { id } }))
      .version;

  /** PATCH /catalogo-estudio/productos/:id con la versión vigente (salvo que venga). */
  const editarProducto = async (
    id: string,
    cambios: CuerpoProducto & { estado?: 'ACTIVO' | 'INACTIVO' },
    s: SesionMinima = arq,
    version?: number,
  ) =>
    patch(
      `/catalogo-estudio/productos/${id}`,
      { version: version ?? (await versionProducto(id)), ...cambios },
      s,
    );

  /** GET /catalogo-estudio/productos con filtros. */
  const productos = (q: string = '', s: SesionMinima = arq) =>
    get(`/catalogo-estudio/productos${q}`, s);

  /** Sube una foto del producto por tus (entidadId = producto); devuelve la respuesta y el id. */
  async function subirFotoProducto(
    productoId: string,
    s: SesionMinima = arq,
    contenido?: Buffer,
  ) {
    return legajos.subir(
      ENTIDAD_FOTO_PRODUCTO,
      productoId,
      s,
      contenido ?? (await legajos.jpeg()),
      { nombre: 'producto.jpg', tipo: 'image/jpeg' },
    );
  }

  /** Como `subirFotoProducto`, exigiendo 204; devuelve el id del archivo. */
  async function fotoProducto(productoId: string, contenido?: Buffer) {
    const { res, archivoId } = await subirFotoProducto(
      productoId,
      arq,
      contenido,
    );
    if (res.status !== 204)
      throw new Error(`foto de producto: ${res.status} ${res.text}`);
    return archivoId;
  }

  /** DELETE /catalogo-estudio/productos/:id/fotos/:archivoId. */
  const quitarFotoProducto = (
    productoId: string,
    archivoId: string,
    s: SesionMinima = arq,
  ) => del(`/catalogo-estudio/productos/${productoId}/fotos/${archivoId}`, s);

  // ------------------------------------------------------------- selecciones

  /** Opción libre con link, precio orientativo, medidas y notas. */
  const opcionLibre = (d: CuerpoOpcion = {}): CuerpoOpcion => ({
    id: randomUUID(),
    titulo: 'Monocomando FV Arizona',
    link: 'https://tienda.ejemplo.com/fv-arizona',
    precioOrientativo: '85000.00',
    medidas: '25 x 18 cm',
    notas: 'Terminación cromo',
    recomendada: false,
    ...d,
  });

  /** Opción del catálogo: producto y cantidad (el título lo copia el backend). */
  const opcionCatalogo = (
    productoId: string,
    cantidad = '2',
    d: CuerpoOpcion = {},
  ): CuerpoOpcion => ({
    id: randomUUID(),
    productoId,
    cantidad,
    recomendada: false,
    ...d,
  });

  /** Foto de una opción libre por tus (entidadId = obra); devuelve la respuesta y el id. */
  async function subirFotoOpcion(
    obraId: string,
    s: SesionMinima = arq,
    contenido?: Buffer,
  ) {
    return legajos.subir(
      ENTIDAD_FOTO_OPCION,
      obraId,
      s,
      contenido ?? (await legajos.jpeg()),
      { nombre: 'opcion.jpg', tipo: 'image/jpeg' },
    );
  }

  /** Como `subirFotoOpcion`, exigiendo 204; devuelve el id del archivo. */
  async function fotoOpcion(obraId: string, contenido?: Buffer) {
    const { res, archivoId } = await subirFotoOpcion(obraId, arq, contenido);
    if (res.status !== 204)
      throw new Error(`foto de opción: ${res.status} ${res.text}`);
    return archivoId;
  }

  const cuerpoSeleccion = (d: CuerpoSeleccion = {}) => ({
    id: randomUUID(),
    ubicacion: 'Baño principal',
    titulo: 'Grifería baño principal',
    descripcion: 'Para el lavatorio',
    fechaLimite: hoy(10),
    opciones: [
      opcionLibre({ recomendada: true }),
      opcionLibre({
        titulo: 'Monocomando Hydros',
        precioOrientativo: '62000.00',
      }),
    ],
    ...d,
  });

  /** POST /obras/:obraId/selecciones. */
  const crearSeleccion = (
    obraId: string,
    d: CuerpoSeleccion = {},
    s: SesionMinima = arq,
  ) => post(`/obras/${obraId}/selecciones`, cuerpoSeleccion(d), s);

  /** Como `crearSeleccion`, exigiendo 201; devuelve la selección (proyección ARQ). */
  async function seleccion(obraId: string, d: CuerpoSeleccion = {}) {
    return exigir<Seleccion>(await crearSeleccion(obraId, d), 201, 'selección');
  }

  const versionSeleccion = async (id: string) =>
    (await ctx.prisma.seleccion.findUniqueOrThrow({ where: { id } })).version;

  /** GET /obras/:obraId/terminaciones. */
  const vista = (obraId: string, s: SesionMinima = arq) =>
    get(`/obras/${obraId}/terminaciones`, s);

  /** GET /selecciones/:id. */
  const detalle = (id: string, s: SesionMinima = arq) =>
    get(`/selecciones/${id}`, s);

  /** POST /selecciones/:id/elegir con la versión vigente (salvo que venga). */
  const elegir = async (
    id: string,
    opcionId: string,
    s: SesionMinima,
    version?: number,
  ) =>
    post(
      `/selecciones/${id}/elegir`,
      { version: version ?? (await versionSeleccion(id)), opcionId },
      s,
    );

  /** PATCH /selecciones/:id/fecha-limite con la versión vigente (salvo que venga). */
  const prorrogar = async (
    id: string,
    fechaLimite: string,
    s: SesionMinima = arq,
    version?: number,
  ) =>
    patch(
      `/selecciones/${id}/fecha-limite`,
      { version: version ?? (await versionSeleccion(id)), fechaLimite },
      s,
    );

  /** POST /selecciones/:id/cancelar con la versión vigente (salvo que venga). */
  const cancelar = async (
    id: string,
    motivo: string | undefined,
    s: SesionMinima = arq,
    version?: number,
  ) =>
    post(
      `/selecciones/${id}/cancelar`,
      {
        version: version ?? (await versionSeleccion(id)),
        ...(motivo !== undefined && { motivo }),
      },
      s,
    );

  /** POST /selecciones/:id/reabrir con la versión vigente (salvo que venga). */
  const reabrir = async (
    id: string,
    motivo: string | undefined,
    s: SesionMinima = arq,
    version?: number,
  ) =>
    post(
      `/selecciones/${id}/reabrir`,
      {
        version: version ?? (await versionSeleccion(id)),
        ...(motivo !== undefined && { motivo }),
      },
      s,
    );

  /** POST /selecciones/:id/comentarios. */
  const comentar = (
    id: string,
    texto: string,
    s: SesionMinima,
    comentarioId: string = randomUUID(),
  ) => post(`/selecciones/${id}/comentarios`, { id: comentarioId, texto }, s);

  /** POST /selecciones/:id/compra con la versión vigente (salvo que venga). */
  const marcarCompra = async (
    id: string,
    estado: 'COMPRADO' | 'ENTREGADO',
    via?: 'ESTUDIO' | 'CUENTA_CLIENTE' | 'COMPRA_DIRECTA' | 'CATALOGO',
    s: SesionMinima = arq,
    version?: number,
  ) =>
    post(
      `/selecciones/${id}/compra`,
      {
        version: version ?? (await versionSeleccion(id)),
        estado,
        ...(via && { via }),
      },
      s,
    );

  /** Id de la venta de una selección elegida (en la base). */
  const ventaDe = async (seleccionId: string) =>
    (
      await ctx.prisma.seleccion.findUniqueOrThrow({
        where: { id: seleccionId },
      })
    ).ventaId;

  /**
   * Producto del catálogo ofrecido en una selección (una opción libre y la del
   * producto) y elegido por `quien` (el titular por defecto); devuelve la
   * selección, la opción elegida, el producto y la venta.
   */
  async function ventaElegida(
    o: { obra: { id: string }; cliente: Sesion },
    d: {
      producto?: CuerpoProducto;
      cantidad?: string;
      quien?: SesionMinima;
    } = {},
  ) {
    const p = await producto(d.producto);
    const delCatalogo = opcionCatalogo(p.id, d.cantidad ?? '2');
    const sel = await seleccion(o.obra.id, {
      opciones: [opcionLibre(), delCatalogo],
    });
    const r = exigir<Seleccion>(
      await elegir(sel.id, delCatalogo.id!, d.quien ?? o.cliente),
      200,
      'elegir',
    );
    const ventaId = await ventaDe(sel.id);
    if (!ventaId) throw new Error('elegir: no se creó la venta');
    return { seleccion: r, opcionId: delCatalogo.id!, producto: p, ventaId };
  }

  // ------------------------------------------------------------ ventas y pagos

  /** Comprobante (PDF salvo que se pida JPEG) por tus (entidadId = obra); devuelve el id. */
  async function subirComprobanteVenta(
    obraId: string,
    s: SesionMinima,
    opciones: { jpeg?: boolean } = {},
  ) {
    const { res, archivoId } = await legajos.subir(
      ENTIDAD_COMPROBANTE_VENTA,
      obraId,
      s,
      opciones.jpeg ? await legajos.jpeg() : PDF,
      opciones.jpeg
        ? { nombre: 'transferencia.jpg', tipo: 'image/jpeg' }
        : { nombre: 'transferencia.pdf', tipo: 'application/pdf' },
    );
    if (res.status !== 204)
      throw new Error(`comprobante de venta: ${res.status} ${res.text}`);
    return archivoId;
  }

  /** GET /catalogo-estudio/ventas/:id. */
  const venta = (id: string, s: SesionMinima = arq) =>
    get(`/catalogo-estudio/ventas/${id}`, s);

  /** GET /catalogo-estudio/ventas con filtros. */
  const ventas = (q: string = '', s: SesionMinima = arq) =>
    get(`/catalogo-estudio/ventas${q}`, s);

  /** POST /catalogo-estudio/ventas/:id/pagos, subiendo el comprobante si no viene. */
  async function pagarVenta(
    ventaId: string,
    obraId: string,
    s: SesionMinima,
    d: { id?: string; fecha?: string; comprobanteId?: string } = {},
  ) {
    const comprobanteId =
      d.comprobanteId ?? (await subirComprobanteVenta(obraId, s));
    return post(
      `/catalogo-estudio/ventas/${ventaId}/pagos`,
      { id: randomUUID(), fecha: hoy(), ...d, comprobanteId },
      s,
    );
  }

  /** Como `pagarVenta`, exigiendo 201; devuelve el pago. */
  async function pagoVenta(ventaId: string, obraId: string, s: SesionMinima) {
    const r = exigir<RespuestaPago>(
      await pagarVenta(ventaId, obraId, s),
      201,
      'pago de venta',
    );
    return r.pago;
  }

  const versionPago = async (id: string) =>
    (await ctx.prisma.pagoVenta.findUniqueOrThrow({ where: { id } })).version;

  /** POST /catalogo-estudio/pagos/:id/validar; por defecto, hoy y la versión vigente. */
  const validarPago = async (
    id: string,
    d: { fechaAcreditacion?: string; version?: number } = {},
    s: SesionMinima = adm,
  ) =>
    post(
      `/catalogo-estudio/pagos/${id}/validar`,
      {
        version: d.version ?? (await versionPago(id)),
        fechaAcreditacion: d.fechaAcreditacion ?? hoy(),
      },
      s,
    );

  /** POST /catalogo-estudio/pagos/:id/rechazar con la versión vigente (salvo que venga). */
  const rechazarPago = async (
    id: string,
    motivo: string | undefined,
    s: SesionMinima = adm,
    version?: number,
  ) =>
    post(
      `/catalogo-estudio/pagos/${id}/rechazar`,
      {
        version: version ?? (await versionPago(id)),
        ...(motivo !== undefined && { motivo }),
      },
      s,
    );

  /** POST /catalogo-estudio/ventas/:id/pagos-manuales, subiendo el adjunto si no viene. */
  async function pagoManualVenta(
    ventaId: string,
    obraId: string,
    d: {
      id?: string;
      medio?: 'EFECTIVO' | 'TRANSFERENCIA';
      fechaAcreditacion?: string;
      adjuntoId?: string;
    } = {},
    s: SesionMinima = adm,
  ) {
    const adjuntoId = d.adjuntoId ?? (await subirComprobanteVenta(obraId, s));
    return post(
      `/catalogo-estudio/ventas/${ventaId}/pagos-manuales`,
      {
        id: randomUUID(),
        medio: 'EFECTIVO',
        fechaAcreditacion: hoy(),
        ...d,
        adjuntoId,
      },
      s,
    );
  }

  /** Venta cobrada de punta a punta: comprobante del titular y validación. */
  async function cobrar(ventaId: string, obraId: string, cliente: Sesion) {
    const p = await pagoVenta(ventaId, obraId, cliente);
    return exigir<RespuestaPago>(await validarPago(p.id), 200, 'validar');
  }

  // ------------------------------------------------------------------ visitas

  const cuerpoVisita = (d: CuerpoVisita = {}) => ({
    id: randomUUID(),
    inicio: ahoraMas(3 * DIA).toISOString(),
    duracionMin: 90,
    lugar: 'Sanitarios Norte, Av. Rivadavia 5000',
    lista: ['Grifería baño principal', 'Inodoro y bidet'],
    ...d,
  });

  /** POST /obras/:obraId/visitas-compras. */
  const agendarVisita = (
    obraId: string,
    d: CuerpoVisita = {},
    s: SesionMinima = arq,
  ) => post(`/obras/${obraId}/visitas-compras`, cuerpoVisita(d), s);

  /** Como `agendarVisita`, exigiendo 201; devuelve la visita. */
  async function visita(obraId: string, d: CuerpoVisita = {}) {
    return exigir<Visita>(await agendarVisita(obraId, d), 201, 'visita');
  }

  const versionVisita = async (id: string) =>
    (await ctx.prisma.visitaCompras.findUniqueOrThrow({ where: { id } }))
      .version;

  /** PATCH /visitas-compras/:id con la versión vigente (salvo que venga). */
  const modificarVisita = async (
    id: string,
    cambios: Omit<CuerpoVisita, 'id'>,
    s: SesionMinima = arq,
    version?: number,
  ) =>
    patch(
      `/visitas-compras/${id}`,
      { version: version ?? (await versionVisita(id)), ...cambios },
      s,
    );

  /** POST /visitas-compras/:id/cancelar con la versión vigente (salvo que venga). */
  const cancelarVisita = async (
    id: string,
    motivo: string | undefined,
    s: SesionMinima = arq,
    version?: number,
  ) =>
    post(
      `/visitas-compras/${id}/cancelar`,
      {
        version: version ?? (await versionVisita(id)),
        ...(motivo !== undefined && { motivo }),
      },
      s,
    );

  /** GET /visitas-compras?desde&hasta (agenda de la Arquitecta). */
  const agendaVisitas = (desde: Date, hasta: Date, s: SesionMinima = arq) =>
    get(
      `/visitas-compras?desde=${encodeURIComponent(desde.toISOString())}&hasta=${encodeURIComponent(hasta.toISOString())}`,
      s,
    );

  // ------------------------------------------------------------------- lista

  /** GET /obras/:obraId/lista-compras. */
  const listaCompras = (obraId: string, s: SesionMinima = arq) =>
    get(`/obras/${obraId}/lista-compras`, s);

  // ----------------------------------------------------------------- barrido

  /** Corre el barrido de recordatorios (selecciones y visitas) una vez. */
  async function barrido() {
    await ctx.app.get(BarridoTerminaciones).recordatorios();
  }

  return {
    get,
    post,
    patch,
    del,
    exigir,
    hoy,
    ahoraMas,
    obraConCliente,
    obraConDisenador,
    forzarEstado: g.forzarEstado,
    contacto: g.contacto,
    descargar: g.descargar,
    auditoria: g.auditoria,
    emails: g.emails,
    esperarEmail: g.esperarEmail,
    jpeg: legajos.jpeg,
    gastos: g,
    // productos
    cuerpoProducto,
    crearProducto,
    producto,
    versionProducto,
    editarProducto,
    productos,
    subirFotoProducto,
    fotoProducto,
    quitarFotoProducto,
    // selecciones
    opcionLibre,
    opcionCatalogo,
    subirFotoOpcion,
    fotoOpcion,
    cuerpoSeleccion,
    crearSeleccion,
    seleccion,
    versionSeleccion,
    vista,
    detalle,
    elegir,
    prorrogar,
    cancelar,
    reabrir,
    comentar,
    marcarCompra,
    ventaDe,
    ventaElegida,
    // ventas
    subirComprobanteVenta,
    venta,
    ventas,
    pagarVenta,
    pagoVenta,
    versionPago,
    validarPago,
    rechazarPago,
    pagoManualVenta,
    cobrar,
    // visitas
    cuerpoVisita,
    agendarVisita,
    visita,
    versionVisita,
    modificarVisita,
    cancelarVisita,
    agendaVisitas,
    // lista
    listaCompras,
    barrido,
  };
}

/** Producto para la Arquitecta (plan §6.1). */
export type Producto = {
  id: string;
  nombre: string;
  descripcion: string | null;
  categoria: Categoria;
  medidas: string | null;
  precioVenta: string;
  costo: string;
  margen: { monto: string; porcentaje: string | null };
  proveedor: string;
  estado: 'ACTIVO' | 'INACTIVO';
  fotos: { archivoId: string; miniatura: unknown }[];
  version: number;
};

/** Opción de una selección (plan §6.7); las claves dependen del rol. */
export type Opcion = {
  id: string;
  orden: number;
  titulo: string;
  medidas: string | null;
  notas: string | null;
  recomendada: boolean;
  link?: string | null;
  precioOrientativo?: string | null;
  fotos: { archivoId: string; miniatura: unknown }[];
  delCatalogo: boolean;
  cantidad: string | null;
  precioVenta?: string | null;
  total?: string | null;
  producto?: {
    id: string;
    nombre: string;
    costo: string;
    margen: unknown;
    estado: string;
  } | null;
};

/** Pago de una venta (plan §6.4). */
export type PagoVenta = {
  id: string;
  estado: 'SUBIDO' | 'VALIDADO' | 'RECHAZADO';
  monto: string;
  fecha: string;
  fechaAcreditacion: string | null;
  medio: 'TRANSFERENCIA' | 'EFECTIVO';
  motivo: string | null;
  recibo: { numero: string; emitidoEn: string } | null;
  version: number;
};

/** Respuesta de pagar, validar, rechazar y pago manual: el pago y la venta. */
export type RespuestaPago = {
  pago: PagoVenta;
  venta: { id: string; estado: 'POR_COBRAR' | 'COBRADA' | 'ANULADA' };
};

/** Selección (plan §6.7); las claves dependen del rol. */
export type Seleccion = {
  id: string;
  ubicacion: string;
  titulo: string;
  descripcion: string | null;
  fechaLimite: string;
  vencida: boolean;
  estado: 'ABIERTA' | 'ELEGIDA' | 'CANCELADA';
  opciones: Opcion[];
  opcionElegidaId: string | null;
  elegidaEn: string | null;
  estadoCompra: 'POR_COMPRAR' | 'COMPRADO' | 'ENTREGADO' | null;
  via?: string | null;
  venta?: {
    id: string;
    total: string;
    estado: 'POR_COBRAR' | 'COBRADA' | 'ANULADA';
    pago?: {
      id: string;
      estado: string;
      motivo: string | null;
      recibo?: { numero: string; emitidoEn: string } | null;
    } | null;
  } | null;
  motivoCancelacion: string | null;
  comentarios?: {
    id: string;
    autor: { nombre: string; rol: string };
    texto: string;
    creadoEn: string;
  }[];
  puedo: Record<
    | 'elegir'
    | 'comentar'
    | 'pagar'
    | 'prorrogar'
    | 'cancelar'
    | 'reabrir'
    | 'marcarCompra',
    boolean
  >;
  version: number;
};

/** Visita de compras (plan §6.7). */
export type Visita = {
  id: string;
  inicio: string;
  fin: string;
  lugar: string;
  lista: string[];
  estado: 'AGENDADA' | 'CANCELADA';
  pasada: boolean;
  motivo: string | null;
  version: number;
};

/** GET /obras/:obraId/terminaciones (plan §6.3). */
export type VistaTerminaciones = {
  obra: { id: string; nombre: string; estado: string };
  selecciones: Seleccion[];
  visitas?: Visita[];
  puedo: { crear: boolean; agendar: boolean };
};

/** Ítem de la lista de compras de la obra (plan §6.5). */
export type ItemLista = {
  origen: 'PEDIDO' | 'ELECCION' | 'COMPRA_DIRECTA';
  id: string;
  descripcion: string;
  detalle: string | null;
  estado: 'POR_COMPRAR' | 'COMPRADO' | 'ENTREGADO';
  via?: string | null;
  fecha?: string | null;
  venta?: { id: string; total: string; estado: string } | null;
  enlace: { pedidoId?: string; seleccionId?: string; entregaId?: string };
};
