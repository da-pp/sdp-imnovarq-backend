// Apoyo de los e2e de caja chica (spec 011): obras creadas como en producción,
// comprobantes y recibos por tus, fondos, ampliaciones y gastos por la API, y
// estados de obra forzados en la base (como pagos-contratistas.ts).
import { randomUUID } from 'node:crypto';
import type { EstadoObra } from '../../../src/generated/prisma/enums.js';
import type { Contexto } from './app-de-prueba.js';
import { apiLegajos, diaArgentina, PDF } from './legajos.js';
import { apiObras } from './obras.js';
import type { Sesion } from './sesion.js';

type SesionMinima = { auth: { Authorization: string } };

export const ENTIDAD_RECIBO = 'caja-chica-recibo';
export const ENTIDAD_COMPROBANTE_CAJA = 'caja-chica-comprobante';

export type CuerpoFondo = {
  id?: string;
  obraId: string;
  responsableId: string;
  monto?: string;
  fecha?: string;
  comprobanteId?: string;
};

export function apiCajaChica(ctx: Contexto, arq: Sesion, adm: Sesion) {
  const obras = apiObras(ctx, arq, adm);
  const legajos = apiLegajos(ctx);
  const { get, post, patch } = legajos;

  /** Obra en Pendiente de inicio (seña validada). */
  const obraNueva = async () => (await obras.obraCreada()).obra;

  /** Como `obraNueva`, con la sesión y la ficha del cliente (visibilidad). */
  const obraConCliente = () => obras.obraCreada();

  /** Fuerza el estado de la obra en la base (cancelada, cerrada…). */
  const forzarEstado = (obraId: string, estado: EstadoObra) =>
    ctx.prisma.obra.update({ where: { id: obraId }, data: { estado } });

  /** Comprobante PDF por tus (entidadId = obra); devuelve el id. */
  async function subirComprobante(obraId: string, s: SesionMinima = adm) {
    const { res, archivoId } = await legajos.subir(
      ENTIDAD_COMPROBANTE_CAJA,
      obraId,
      s,
      PDF,
      { nombre: 'entrega.pdf', tipo: 'application/pdf' },
    );
    if (res.status !== 204)
      throw new Error(`comprobante: ${res.status} ${res.text}`);
    return archivoId;
  }

  /** Recibo por tus (entidadId = obra), JPEG salvo que se pida PDF. */
  async function subirRecibo(
    obraId: string,
    s: SesionMinima,
    opciones: { contenido?: Buffer; pdf?: boolean } = {},
  ) {
    const { res, archivoId } = await legajos.subir(
      ENTIDAD_RECIBO,
      obraId,
      s,
      opciones.pdf ? PDF : (opciones.contenido ?? (await legajos.jpeg())),
      opciones.pdf
        ? { nombre: 'ticket.pdf', tipo: 'application/pdf' }
        : { nombre: 'ticket.jpg', tipo: 'image/jpeg' },
    );
    if (res.status !== 204)
      throw new Error(`recibo: ${res.status} ${res.text}`);
    return archivoId;
  }

  /** Cuerpo de POST /caja-chica/fondos con id nuevo, $ 10.000 y hoy. */
  const cuerpoFondo = (d: CuerpoFondo & { comprobanteId: string }) => ({
    id: randomUUID(),
    monto: '10000.00',
    fecha: diaArgentina(),
    ...d,
  });

  /** POST /caja-chica/fondos, subiendo el comprobante si no viene. */
  async function asignar(d: CuerpoFondo, s: SesionMinima = adm) {
    const comprobanteId = d.comprobanteId ?? (await subirComprobante(d.obraId));
    return post('/caja-chica/fondos', cuerpoFondo({ ...d, comprobanteId }), s);
  }

  /** Como `asignar`, exigiendo 201; devuelve la rendición. */
  async function fondo(d: CuerpoFondo) {
    const r = await asignar(d);
    if (r.status !== 201)
      throw new Error(`fondo: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body as Rendicion;
  }

  /** POST /caja-chica/fondos/:id/ampliaciones, subiendo el comprobante si no viene. */
  async function ampliar(
    fondoId: string,
    obraId: string,
    d: {
      id?: string;
      monto?: string;
      fecha?: string;
      comprobanteId?: string;
      nota?: string;
    } = {},
    s: SesionMinima = adm,
  ) {
    const comprobanteId = d.comprobanteId ?? (await subirComprobante(obraId));
    return post(
      `/caja-chica/fondos/${fondoId}/ampliaciones`,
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

  /** POST /caja-chica/fondos/:id/gastos, subiendo el recibo si no viene. */
  async function cargarGasto(
    fondoId: string,
    obraId: string,
    s: SesionMinima,
    d: {
      id?: string;
      concepto?: string;
      monto?: string;
      fecha?: string;
      proveedor?: string;
      reciboId?: string;
    } = {},
  ) {
    const reciboId = d.reciboId ?? (await subirRecibo(obraId, s));
    return post(
      `/caja-chica/fondos/${fondoId}/gastos`,
      {
        id: randomUUID(),
        concepto: 'Tornillos',
        monto: '1000.00',
        fecha: diaArgentina(),
        proveedor: 'Ferretería del barrio',
        ...d,
        reciboId,
      },
      s,
    );
  }

  const versionGasto = async (id: string) =>
    (await ctx.prisma.gastoCajaChica.findUniqueOrThrow({ where: { id } }))
      .version;

  /** POST /caja-chica/gastos/:id/aprobar con la versión vigente (salvo que venga). */
  const aprobar = async (
    gastoId: string,
    s: SesionMinima = arq,
    d: { version?: number; motivo?: string } = {},
  ) =>
    post(
      `/caja-chica/gastos/${gastoId}/aprobar`,
      {
        version: d.version ?? (await versionGasto(gastoId)),
        ...(d.motivo !== undefined && { motivo: d.motivo }),
      },
      s,
    );

  /** POST /caja-chica/gastos/:id/rechazar con la versión vigente (salvo que venga). */
  const rechazar = async (
    gastoId: string,
    motivo: string | undefined,
    s: SesionMinima = arq,
    version?: number,
  ) =>
    post(
      `/caja-chica/gastos/${gastoId}/rechazar`,
      {
        version: version ?? (await versionGasto(gastoId)),
        ...(motivo !== undefined && { motivo }),
      },
      s,
    );

  /** POST /caja-chica/fondos/:id/reintegros, subiendo el comprobante si no viene. */
  async function reintegrar(
    fondoId: string,
    obraId: string,
    gastoIds: string[],
    d: {
      id?: string;
      medio?: 'TRANSFERENCIA' | 'EFECTIVO';
      fecha?: string;
      comprobanteId?: string;
    } = {},
    s: SesionMinima = adm,
  ) {
    const comprobanteId = d.comprobanteId ?? (await subirComprobante(obraId));
    return post(
      `/caja-chica/fondos/${fondoId}/reintegros`,
      {
        id: randomUUID(),
        medio: 'TRANSFERENCIA',
        fecha: diaArgentina(),
        gastoIds,
        ...d,
        comprobanteId,
      },
      s,
    );
  }

  /** Descarga binaria (recibo, comprobante). */
  const descargar = (ruta: string, s: SesionMinima) =>
    get(ruta, s)
      .buffer(true)
      .parse((res, cb) => {
        const partes: Buffer[] = [];
        res.on('data', (c: Buffer) => partes.push(c));
        res.on('end', () => cb(null, Buffer.concat(partes)));
      });

  /** GET de la rendición en CSV, como texto. */
  const csv = (obraId: string, s: SesionMinima) =>
    get(`/obras/${obraId}/caja-chica/rendicion.csv`, s)
      .buffer(true)
      .parse((res, cb) => {
        let t = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (t += c));
        res.on('end', () => cb(null, t));
      });

  const versionFondo = async (id: string) =>
    (await ctx.prisma.fondoCajaChica.findUniqueOrThrow({ where: { id } }))
      .version;

  /** PATCH /caja-chica/fondos/:id con la versión vigente (salvo que venga). */
  const cambiarResponsable = async (
    fondoId: string,
    responsableId: string,
    s: SesionMinima = adm,
    version?: number,
  ) =>
    patch(
      `/caja-chica/fondos/${fondoId}`,
      { version: version ?? (await versionFondo(fondoId)), responsableId },
      s,
    );

  const rendicion = (obraId: string, s: SesionMinima) =>
    get(`/obras/${obraId}/caja-chica`, s);

  /** Acciones de auditoría registradas sobre una entidad. */
  const auditoria = (entidadId: string) =>
    ctx.prisma.registroAuditoria.findMany({
      where: { entidadId },
      orderBy: { fecha: 'asc' },
    });

  return {
    get,
    post,
    patch,
    obraNueva,
    obraConCliente,
    forzarEstado,
    subirComprobante,
    subirRecibo,
    jpeg: legajos.jpeg,
    cuerpoFondo,
    asignar,
    fondo,
    ampliar,
    cargarGasto,
    versionGasto,
    aprobar,
    rechazar,
    reintegrar,
    descargar,
    csv,
    versionFondo,
    cambiarResponsable,
    rendicion,
    auditoria,
  };
}

/** Rendición de GET /obras/:obraId/caja-chica (plan §6.1). */
export type Rendicion = {
  fondo: {
    id: string;
    version: number;
    obra: { id: string; nombre: string; estado: string };
    responsable: {
      id: string;
      nombre: string;
      apellido: string;
      perfil: string;
    };
    montoInicial: string;
    fecha: string;
    tieneComprobante: boolean;
  };
  resumen: {
    asignado: string;
    ampliado: string;
    saldo: string;
    reintegrado: string;
    porReintegrar: string;
    gastado: Record<string, string>;
  };
  ampliaciones: { id: string; monto: string }[];
  gastos: Gasto[];
  reintegros: { id: string; monto: string; gastoIds: string[] }[];
  puedo: Record<string, boolean>;
};

/** Gasto de caja chica (plan §6.4). */
export type Gasto = {
  id: string;
  concepto: string;
  monto: string;
  fecha: string;
  proveedor: string;
  estado: string;
  superaSaldo: boolean;
  saldoTrasCarga: string;
  motivo: string | null;
  cargadoPor: { id: string; nombre: string; apellido: string };
  revisadoPor: { id: string; nombre: string; apellido: string } | null;
  revisadoEn: string | null;
  reintegroId: string | null;
  tieneRecibo: boolean;
  version: number;
};
