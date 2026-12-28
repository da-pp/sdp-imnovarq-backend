// Apoyo de los e2e de gastos del cliente (spec 012): obras creadas como en
// producción (seña validada), cuentas por moneda, tickets y comprobantes por
// tus, solicitudes, gastos y movimientos por la API, y estados de obra
// forzados en la base (como caja-chica.ts).
import { randomUUID } from 'node:crypto';
import { extractText, getDocumentProxy } from 'unpdf';
import type { EstadoObra } from '../../../src/generated/prisma/enums.js';
import { type Contexto, esperarA } from './app-de-prueba.js';
import type { TipoMensaje } from './dobles.js';
import { apiLegajos, diaArgentina, PDF } from './legajos.js';
import { apiObras } from './obras.js';
import { crearContacto } from './presupuestos.js';
import { iniciarSesion, type Sesion } from './sesion.js';

type SesionMinima = { auth: { Authorization: string } };

export const ENTIDAD_TICKET = 'gastos-cliente-ticket';
export const ENTIDAD_COMPROBANTE = 'gastos-cliente-comprobante';

export type Moneda = 'ARS' | 'USD';
export type Modalidad = 'CUENTA_CORRIENTE' | 'FONDO_ANTICIPADO';

/** Cuerpo de PUT /obras/:obraId/cuenta-cliente/:moneda (plan §6.1). */
export type CuerpoCuenta = {
  modalidad?: Modalidad;
  umbral?: string | null;
  minimoReposicion?: string | null;
  version?: number;
};

/** Texto de un PDF (recibo). */
export const textoPdf = async (pdf: Buffer) =>
  (
    await extractText(await getDocumentProxy(new Uint8Array(pdf)), {
      mergePages: true,
    })
  ).text;

/** Todas las claves del JSON, a cualquier profundidad. */
export function claves(v: unknown, acc = new Set<string>()): Set<string> {
  if (Array.isArray(v)) for (const x of v) claves(x, acc);
  else if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      acc.add(k);
      claves(x, acc);
    }
  return acc;
}

export function apiGastosCliente(ctx: Contexto, arq: Sesion, adm: Sesion) {
  const obras = apiObras(ctx, arq, adm);
  const legajos = apiLegajos(ctx);
  const { get, post } = legajos;
  const put = (ruta: string, cuerpo: object, s: SesionMinima) =>
    ctx.http().put(`/api/v1${ruta}`).set(s.auth).send(cuerpo);

  /** Obra en Pendiente de inicio (seña validada), con la sesión y la ficha del cliente. */
  const obraConCliente = () => obras.obraCreada();

  /** Fuerza el estado de la obra en la base (cancelada, cerrada…). */
  const forzarEstado = (obraId: string, estado: EstadoObra) =>
    ctx.prisma.obra.update({ where: { id: obraId }, data: { estado } });

  /** Contacto adicional del cliente con su sesión (002, RF-8). */
  async function contacto(
    clienteId: string,
    permiso: 'COMPLETO' | 'SOLO_LECTURA',
  ) {
    const usuario = await crearContacto(ctx, clienteId, permiso);
    return { usuario, sesion: await iniciarSesion(ctx, usuario.email) };
  }

  /** PUT /obras/:obraId/cuenta-cliente/:moneda (cuenta corriente y valores por defecto, salvo que vengan). */
  const configurar = (
    obraId: string,
    moneda: Moneda,
    d: CuerpoCuenta = {},
    s: SesionMinima = arq,
  ) =>
    put(
      `/obras/${obraId}/cuenta-cliente/${moneda}`,
      {
        modalidad: 'CUENTA_CORRIENTE',
        umbral: null,
        minimoReposicion: null,
        ...d,
      },
      s,
    );

  /** Como `configurar`, exigiendo 201 o 200; devuelve la cuenta. */
  async function cuenta(obraId: string, moneda: Moneda, d: CuerpoCuenta = {}) {
    const r = await configurar(obraId, moneda, d);
    if (r.status !== 201 && r.status !== 200)
      throw new Error(`cuenta: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body as Cuenta;
  }

  /** Obra nueva con la cuenta de una moneda configurada. */
  async function obraConCuenta(
    d: CuerpoCuenta & { moneda?: Moneda } = {},
  ): Promise<
    Awaited<ReturnType<typeof obraConCliente>> & {
      cuentaId: string;
      cuenta: Cuenta;
    }
  > {
    const o = await obraConCliente();
    const { moneda = 'ARS', ...resto } = d;
    const c = await cuenta(o.obra.id, moneda, resto);
    return { ...o, cuentaId: c.id, cuenta: c };
  }

  /** GET /obras/:obraId/cuenta-cliente. */
  const vista = (obraId: string, s: SesionMinima = arq) =>
    get(`/obras/${obraId}/cuenta-cliente`, s);

  /** Resumen de la cuenta de una moneda en la vista (exige 200). */
  async function resumen(obraId: string, moneda: Moneda = 'ARS') {
    const r = await vista(obraId);
    if (r.status !== 200)
      throw new Error(`vista: ${r.status} ${JSON.stringify(r.body)}`);
    return (r.body as Vista).cuentas.find((c) => c.moneda === moneda)!.resumen;
  }

  /** Ticket por tus (entidadId = obra), JPEG salvo que se pida PDF; devuelve el id. */
  async function subirTicket(
    obraId: string,
    s: SesionMinima = arq,
    opciones: { contenido?: Buffer; pdf?: boolean } = {},
  ) {
    const { res, archivoId } = await legajos.subir(
      ENTIDAD_TICKET,
      obraId,
      s,
      opciones.pdf ? PDF : (opciones.contenido ?? (await legajos.jpeg())),
      opciones.pdf
        ? { nombre: 'ticket.pdf', tipo: 'application/pdf' }
        : { nombre: 'ticket.jpg', tipo: 'image/jpeg' },
    );
    if (res.status !== 204)
      throw new Error(`ticket: ${res.status} ${res.text}`);
    return archivoId;
  }

  /** Comprobante (PDF salvo que se pida JPEG) por tus (entidadId = obra); devuelve el id. */
  async function subirComprobante(
    obraId: string,
    s: SesionMinima,
    opciones: { jpeg?: boolean } = {},
  ) {
    const { res, archivoId } = await legajos.subir(
      ENTIDAD_COMPROBANTE,
      obraId,
      s,
      opciones.jpeg ? await legajos.jpeg() : PDF,
      opciones.jpeg
        ? { nombre: 'transferencia.jpg', tipo: 'image/jpeg' }
        : { nombre: 'transferencia.pdf', tipo: 'application/pdf' },
    );
    if (res.status !== 204)
      throw new Error(`comprobante: ${res.status} ${res.text}`);
    return archivoId;
  }

  type CuerpoGasto = {
    id?: string;
    concepto?: string;
    proveedor?: string;
    monto?: string;
    fecha?: string;
    aNombreDe?: 'CLIENTE' | 'ESTUDIO';
    ticketId?: string;
    solicitudId?: string;
    /** No sube ni manda ticket: queda Pendiente de aceptación (CA-2.3). */
    sinTicket?: boolean;
  };

  /** POST /cuentas-cliente/:cuentaId/gastos, subiendo el ticket si no viene (salvo `sinTicket`). */
  async function cargarGasto(
    cuentaId: string,
    obraId: string,
    d: CuerpoGasto = {},
    s: SesionMinima = arq,
  ) {
    const { sinTicket, ...resto } = d;
    const ticketId = sinTicket
      ? undefined
      : (resto.ticketId ?? (await subirTicket(obraId, s)));
    return post(
      `/cuentas-cliente/${cuentaId}/gastos`,
      {
        id: randomUUID(),
        concepto: 'Volquete',
        proveedor: 'Volquetes del Sur',
        monto: '1000.00',
        fecha: diaArgentina(),
        aNombreDe: 'CLIENTE',
        ...resto,
        ...(ticketId && { ticketId }),
      },
      s,
    );
  }

  /** Como `cargarGasto`, exigiendo 201; devuelve el gasto. */
  async function gasto(cuentaId: string, obraId: string, d: CuerpoGasto = {}) {
    const r = await cargarGasto(cuentaId, obraId, d);
    if (r.status !== 201)
      throw new Error(`gasto: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.gasto as Gasto;
  }

  /** POST /cuentas-cliente/:cuentaId/solicitudes. */
  const solicitar = (
    cuentaId: string,
    d: {
      id?: string;
      concepto?: string;
      montoEstimado?: string;
      proveedor?: string;
      nota?: string;
    } = {},
    s: SesionMinima = arq,
  ) =>
    post(
      `/cuentas-cliente/${cuentaId}/solicitudes`,
      {
        id: randomUUID(),
        concepto: 'Mesada de granito',
        montoEstimado: '120000.00',
        ...d,
      },
      s,
    );

  /** Como `solicitar`, exigiendo 201; devuelve la solicitud. */
  async function solicitud(
    cuentaId: string,
    d: Parameters<typeof solicitar>[1] = {},
  ) {
    const r = await solicitar(cuentaId, d);
    if (r.status !== 201)
      throw new Error(`solicitud: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.solicitud as Solicitud;
  }

  const versionCuenta = async (id: string) =>
    (await ctx.prisma.cuentaCliente.findUniqueOrThrow({ where: { id } }))
      .version;
  const versionSolicitud = async (id: string) =>
    (
      await ctx.prisma.solicitudGastoCliente.findUniqueOrThrow({
        where: { id },
      })
    ).version;
  const versionGasto = async (id: string) =>
    (await ctx.prisma.gastoCliente.findUniqueOrThrow({ where: { id } }))
      .version;
  const versionMovimiento = async (id: string) =>
    (
      await ctx.prisma.movimientoCuentaCliente.findUniqueOrThrow({
        where: { id },
      })
    ).version;

  /** POST /solicitudes-gasto/:id/aprobar con la versión vigente (salvo que venga). */
  const aprobarSolicitud = async (
    id: string,
    s: SesionMinima,
    version?: number,
  ) =>
    post(
      `/solicitudes-gasto/${id}/aprobar`,
      { version: version ?? (await versionSolicitud(id)) },
      s,
    );

  /** POST /solicitudes-gasto/:id/rechazar con la versión vigente (salvo que venga). */
  const rechazarSolicitud = async (
    id: string,
    motivo: string | undefined,
    s: SesionMinima,
    version?: number,
  ) =>
    post(
      `/solicitudes-gasto/${id}/rechazar`,
      {
        version: version ?? (await versionSolicitud(id)),
        ...(motivo !== undefined && { motivo }),
      },
      s,
    );

  /** Solicitud enviada y aprobada por el cliente; devuelve su id. */
  async function solicitudAprobada(
    cuentaId: string,
    cliente: SesionMinima,
    d: Parameters<typeof solicitar>[1] = {},
  ) {
    const sol = await solicitud(cuentaId, d);
    const r = await aprobarSolicitud(sol.id, cliente);
    if (r.status !== 200)
      throw new Error(`aprobar: ${r.status} ${JSON.stringify(r.body)}`);
    return sol.id;
  }

  /** POST /gastos-cliente/:id/aceptar con la versión vigente (salvo que venga). */
  const aceptarGasto = async (id: string, s: SesionMinima, version?: number) =>
    post(
      `/gastos-cliente/${id}/aceptar`,
      { version: version ?? (await versionGasto(id)) },
      s,
    );

  /** POST /gastos-cliente/:id/rechazar con la versión vigente (salvo que venga). */
  const rechazarGasto = async (
    id: string,
    motivo: string | undefined,
    s: SesionMinima,
    version?: number,
  ) =>
    post(
      `/gastos-cliente/${id}/rechazar`,
      {
        version: version ?? (await versionGasto(id)),
        ...(motivo !== undefined && { motivo }),
      },
      s,
    );

  /** POST /cuentas-cliente/:cuentaId/pagos, subiendo el comprobante si no viene. */
  async function pagar(
    cuentaId: string,
    obraId: string,
    s: SesionMinima,
    d: { id?: string; monto?: string; fecha?: string; comprobanteId?: string },
  ) {
    const comprobanteId =
      d.comprobanteId ?? (await subirComprobante(obraId, s));
    return post(
      `/cuentas-cliente/${cuentaId}/pagos`,
      {
        id: randomUUID(),
        monto: '1000.00',
        fecha: diaArgentina(),
        ...d,
        comprobanteId,
      },
      s,
    );
  }

  /** Como `pagar`, exigiendo 201; devuelve el movimiento. */
  async function pago(
    cuentaId: string,
    obraId: string,
    s: SesionMinima,
    monto: string,
  ) {
    const r = await pagar(cuentaId, obraId, s, { monto });
    if (r.status !== 201)
      throw new Error(`pago: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.movimiento as Movimiento;
  }

  /** POST /movimientos-cuenta/:id/validar; por defecto, lo declarado, hoy y la versión vigente. */
  async function validar(
    id: string,
    d: {
      montoAcreditado?: string;
      fechaAcreditacion?: string;
      version?: number;
    } = {},
    s: SesionMinima = adm,
  ) {
    const m = await ctx.prisma.movimientoCuentaCliente.findUniqueOrThrow({
      where: { id },
    });
    return post(
      `/movimientos-cuenta/${id}/validar`,
      {
        version: m.version,
        montoAcreditado: m.montoDeclarado.toFixed(2),
        fechaAcreditacion: diaArgentina(),
        ...d,
      },
      s,
    );
  }

  /** POST /movimientos-cuenta/:id/rechazar con la versión vigente (salvo que venga). */
  const rechazarMovimiento = async (
    id: string,
    motivo: string | undefined,
    s: SesionMinima = adm,
    version?: number,
  ) =>
    post(
      `/movimientos-cuenta/${id}/rechazar`,
      {
        version: version ?? (await versionMovimiento(id)),
        ...(motivo !== undefined && { motivo }),
      },
      s,
    );

  /** Pago o depósito de punta a punta: el cliente lo sube y Administración lo valida. */
  async function acreditar(
    cuentaId: string,
    obraId: string,
    cliente: SesionMinima,
    monto: string,
  ) {
    const m = await pago(cuentaId, obraId, cliente, monto);
    const r = await validar(m.id);
    if (r.status !== 200)
      throw new Error(`validar: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body as { movimiento: Movimiento; resumen: Resumen };
  }

  /** POST /cuentas-cliente/:cuentaId/pagos-manuales, subiendo el adjunto si no viene. */
  async function pagoManual(
    cuentaId: string,
    obraId: string,
    d: {
      id?: string;
      monto?: string;
      medio?: 'EFECTIVO' | 'TRANSFERENCIA';
      fechaAcreditacion?: string;
      adjuntoId?: string;
    } = {},
    s: SesionMinima = adm,
  ) {
    const adjuntoId = d.adjuntoId ?? (await subirComprobante(obraId, s));
    return post(
      `/cuentas-cliente/${cuentaId}/pagos-manuales`,
      {
        id: randomUUID(),
        monto: '1000.00',
        medio: 'EFECTIVO',
        fechaAcreditacion: diaArgentina(),
        ...d,
        adjuntoId,
      },
      s,
    );
  }

  /** POST /cuentas-cliente/:cuentaId/devoluciones, subiendo el comprobante si no viene. */
  async function devolver(
    cuentaId: string,
    obraId: string,
    d: {
      id?: string;
      monto?: string;
      medio?: 'EFECTIVO' | 'TRANSFERENCIA';
      fecha?: string;
      comprobanteId?: string;
    } = {},
    s: SesionMinima = adm,
  ) {
    const comprobanteId =
      d.comprobanteId ?? (await subirComprobante(obraId, s));
    return post(
      `/cuentas-cliente/${cuentaId}/devoluciones`,
      {
        id: randomUUID(),
        monto: '1000.00',
        medio: 'TRANSFERENCIA',
        fecha: diaArgentina(),
        ...d,
        comprobanteId,
      },
      s,
    );
  }

  /** Descarga binaria (ticket, comprobante, recibo). */
  const descargar = (ruta: string, s: SesionMinima) =>
    get(ruta, s)
      .buffer(true)
      .parse((res, cb) => {
        const partes: Buffer[] = [];
        res.on('data', (c: Buffer) => partes.push(c));
        res.on('end', () => cb(null, Buffer.concat(partes)));
      });

  /** Acciones de auditoría registradas sobre una entidad. */
  const auditoria = (entidadId: string) =>
    ctx.prisma.registroAuditoria.findMany({
      where: { entidadId },
      orderBy: { fecha: 'asc' },
    });

  /** Emails de un tipo a una dirección cuyo `datos[campo]` es `valor`. */
  const emails = (
    para: string,
    tipo: TipoMensaje,
    campo: string,
    valor: string,
  ) =>
    ctx.dobles.notificador
      .de(para, tipo)
      .filter((m) => (m.datos as Record<string, unknown>)[campo] === valor);

  /** Espera el primer email de ese tipo con `datos[campo] = valor` y lo devuelve. */
  const esperarEmail = (
    para: string,
    tipo: TipoMensaje,
    campo: string,
    valor: string,
  ) =>
    esperarA(async () => emails(para, tipo, campo, valor)[0], {
      timeoutMs: 10_000,
    });

  /** Estado del gasto en la base. */
  const estadoGasto = async (id: string) =>
    (await ctx.prisma.gastoCliente.findUniqueOrThrow({ where: { id } })).estado;

  return {
    get,
    post,
    put,
    obras,
    obraConCliente,
    forzarEstado,
    contacto,
    configurar,
    cuenta,
    obraConCuenta,
    vista,
    resumen,
    subirTicket,
    subirComprobante,
    jpeg: legajos.jpeg,
    cargarGasto,
    gasto,
    solicitar,
    solicitud,
    versionCuenta,
    versionSolicitud,
    versionGasto,
    versionMovimiento,
    aprobarSolicitud,
    rechazarSolicitud,
    solicitudAprobada,
    aceptarGasto,
    rechazarGasto,
    pagar,
    pago,
    validar,
    rechazarMovimiento,
    acreditar,
    pagoManual,
    devolver,
    descargar,
    auditoria,
    emails,
    esperarEmail,
    estadoGasto,
  };
}

/** Resumen de una cuenta (plan §6.7); montos como texto, pendientes como cantidades. */
export type Resumen = {
  acreditado: string;
  devuelto: string;
  gastado: string;
  saldo: string;
  sentido: 'A_FAVOR' | 'EN_CONTRA' | 'CERO';
  porAceptar: number;
  porAprobar: number;
  porValidar: number;
  minimo?: string | null;
  bajoMinimo: boolean;
};

/** Cuenta de la vista y de la respuesta del PUT (plan §6.1). */
export type Cuenta = {
  id: string;
  version: number;
  moneda: Moneda;
  modalidad: Modalidad;
  umbral: string;
  umbralPorDefecto: boolean;
  minimoReposicion: string | null;
  minimoPorDefecto: boolean;
  bajoMinimo: boolean;
  resumen: Resumen;
};

/** Gasto (plan §6.7). */
export type Gasto = {
  id: string;
  origen: 'MANUAL' | 'COMPRA_MATERIAL';
  concepto: string;
  proveedor: string;
  monto: string;
  montoEstimado: string | null;
  fecha: string;
  aNombreDe: 'CLIENTE' | 'ESTUDIO' | null;
  estado:
    'CARGADO' | 'PENDIENTE_ACEPTACION' | 'ACEPTADO' | 'RECHAZADO' | 'PAGADO';
  tieneTicket: boolean;
  motivo: string | null;
  aceptadoEn?: string | null;
  rechazadoEn?: string | null;
  pagadoEn?: string | null;
  cargadoEn: string;
  version: number;
};

/** Solicitud de aprobación (plan §6.7). */
export type Solicitud = {
  id: string;
  concepto: string;
  proveedor: string | null;
  montoEstimado: string;
  nota: string | null;
  estado: 'POR_APROBAR' | 'APROBADA' | 'RECHAZADA';
  motivo: string | null;
  respondidaEn?: string | null;
  gastoId?: string | null;
  version: number;
};

/** Movimiento de la cuenta (plan §6.7). */
export type Movimiento = {
  id: string;
  tipo: 'PAGO_SALDO' | 'DEPOSITO' | 'DEVOLUCION';
  estado: 'SUBIDO' | 'VALIDADO' | 'RECHAZADO';
  montoDeclarado: string;
  monto: string | null;
  fecha: string;
  fechaAcreditacion: string | null;
  medio: string;
  motivo: string | null;
  recibo?: { numero: string; emitidoEn: string } | null;
  tieneComprobante: boolean;
  version: number;
};

/** GET /obras/:obraId/cuenta-cliente (plan §6.1). */
export type Vista = {
  obra: { id: string; nombre: string; estado: string };
  cuentas: Cuenta[];
  solicitudes: Solicitud[];
  gastos: Gasto[];
  movimientos: Movimiento[];
  historial: { cuentaId: string; detalle: Record<string, unknown> }[];
  liquidada: boolean;
  puedo: Record<
    | 'configurar'
    | 'solicitar'
    | 'cargarGasto'
    | 'decidir'
    | 'pagar'
    | 'validar'
    | 'registrarPago'
    | 'devolver',
    boolean
  >;
};
