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
    forzarEstado,
    subirComprobante,
    subirRecibo,
    jpeg: legajos.jpeg,
    cuerpoFondo,
    asignar,
    fondo,
    ampliar,
    cargarGasto,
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
  gastos: { id: string; estado: string; monto: string; version: number }[];
  reintegros: { id: string; monto: string }[];
  puedo: Record<string, boolean>;
};
