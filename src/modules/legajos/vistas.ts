// Spec 010 (plan §6.5): cómo se muestra un legajo a cada perfil. Los datos
// sensibles (DNI, CUIT, CBU, alias, fecha de nacimiento) solo van en
// `legajoCompleto` (Administración y titular); a la Arquitecta las claves no
// se le mandan (regla 5, CA-1.7).
import type {
  Archivo,
  CambioCbu,
  DocumentoLegajo,
  Prisma,
} from '../../generated/prisma/client.js';
import type { RelojPort } from '../../common/puertos.js';
import { hoyEnArgentina } from '../cobros/disparadores/fechas.js';
import { aDia, aDiaONull } from '../cronograma/dias.js';
import {
  faltantes,
  type LegajoParaCompletitud,
  type PerfilLegajo,
} from './dominio/completitud.js';
import { habilitacion, vigente } from './dominio/habilitacion.js';
import type { MetricasContratista } from './metricas.js';

/**
 * CA-5.1: obras y tareas realizadas, % de correcciones y días de atraso, con
 * las mismas cuentas que los candidatos (`metricasContratistas`). Sin la
 * calificación, que solo ve la Arquitecta (CA-5.2). null para diseñadores.
 */
export type Historial = Omit<MetricasContratista, 'calificacion'> | null;

export const historialDe = (m: MetricasContratista | undefined): Historial =>
  m
    ? {
        obras: m.obras,
        tareasRealizadas: m.tareasRealizadas,
        pctCorrecciones: m.pctCorrecciones,
        diasAtraso: m.diasAtraso,
      }
    : null;

/** Día de hoy en Argentina, "AAAA-MM-DD". */
export const hoyDe = (reloj: RelojPort) => aDia(hoyEnArgentina(reloj.ahora()));

const masDias = (dia: string, dias: number) =>
  aDia(new Date(new Date(`${dia}T00:00:00Z`).getTime() + dias * 86_400_000));

export const INCLUDE_AYUDANTE = {
  documentos: {
    where: { actual: true, tipo: 'ART' },
    select: { id: true, vencimiento: true },
  },
} satisfies Prisma.AyudanteInclude;

export type AyudanteConArt = Prisma.AyudanteGetPayload<{
  include: typeof INCLUDE_AYUDANTE;
}>;

export const INCLUDE_LEGAJO = {
  usuario: {
    select: {
      id: true,
      nombre: true,
      apellido: true,
      email: true,
      telefono: true,
      perfil: true,
      estado: true,
    },
  },
  gremios: { include: { rubro: { select: { id: true, nombre: true } } } },
  documentos: {
    where: { actual: true, ayudanteId: null },
    include: { archivo: { select: { id: true, nombre: true, mime: true } } },
    orderBy: { tipo: 'asc' },
  },
  ayudantes: { include: INCLUDE_AYUDANTE, orderBy: { createdAt: 'asc' } },
  cambiosCbu: { where: { estado: 'PENDIENTE' } },
} satisfies Prisma.LegajoInclude;

export type LegajoConRelaciones = Prisma.LegajoGetPayload<{
  include: typeof INCLUDE_LEGAJO;
}>;

export const perfilDe = (l: LegajoConRelaciones): PerfilLegajo =>
  l.usuario.perfil === 'DISENADOR' ? 'DISENADOR' : 'CONTRATISTA';

/** Datos planos para el dominio; el teléfono es el de la cuenta (H1). */
export function plano(
  l: LegajoConRelaciones,
): Omit<LegajoParaCompletitud, 'documentos'> {
  return {
    dni: l.dni,
    fechaNacimiento: aDiaONull(l.fechaNacimiento),
    fotoArchivoId: l.fotoArchivoId,
    telefono: l.usuario.telefono,
    cuit: l.cuit,
    condicionIva: l.condicionIva,
    banco: l.banco,
    cbu: l.cbu,
    aliasCbu: l.aliasCbu,
    cantidadGremios: l.gremios.length,
    zona: l.zona,
    cantidadAyudantes: l.cantidadAyudantes,
  };
}

/**
 * Faltantes y habilitación para `hoy` (CA-1.3, CA-1.4). El diseñador no tiene
 * habilitación: `habilitado` es null.
 */
export function estadoLegajo(l: LegajoConRelaciones, hoy: string) {
  const perfil = perfilDe(l);
  const docs = l.documentos.map((d) => ({
    tipo: d.tipo,
    vencimiento: aDia(d.vencimiento),
  }));
  const datos = plano(l);
  const f = faltantes({ ...datos, documentos: docs }, perfil);
  if (perfil === 'DISENADOR')
    return { faltantes: f, habilitado: null, motivos: [] };
  const h = habilitacion(datos, docs, hoy, hoy);
  return { faltantes: f, habilitado: h.ok, motivos: h.ok ? [] : h.motivos };
}

const cuenta = (l: LegajoConRelaciones) => ({
  id: l.usuario.id,
  nombre: l.usuario.nombre,
  apellido: l.usuario.apellido,
  email: l.usuario.email,
  telefono: l.usuario.telefono,
  perfil: l.usuario.perfil,
  estado: l.usuario.estado,
});

/** Lo que ven todos los que leen el legajo, sin datos sensibles. */
function base(l: LegajoConRelaciones, hoy: string) {
  return {
    id: l.id,
    version: l.version,
    usuario: cuenta(l),
    tieneFoto: l.fotoArchivoId !== null,
    nombreFantasia: l.nombreFantasia,
    condicionIva: l.condicionIva,
    banco: l.banco,
    gremios: l.gremios.map((g) => ({ id: g.rubro.id, nombre: g.rubro.nombre })),
    zona: l.zona,
    cantidadAyudantes: l.cantidadAyudantes,
    ...estadoLegajo(l, hoy),
  };
}

type DocumentoConArchivo = DocumentoLegajo & {
  archivo: Pick<Archivo, 'id' | 'nombre' | 'mime'>;
};

function documentoVista(
  d: DocumentoConArchivo,
  hoy: string,
  conArchivo: boolean,
) {
  const vencimiento = aDia(d.vencimiento);
  return {
    id: d.id,
    tipo: d.tipo,
    vencimiento,
    vigente: vigente(vencimiento, hoy),
    ...(conArchivo && {
      archivo: { nombre: d.archivo.nombre, mime: d.archivo.mime },
    }),
  };
}

/** Ayudante (RF-2). Sin DNI para la Arquitecta (H11). */
export function ayudanteVista(a: AyudanteConArt, hoy: string, conDni: boolean) {
  const art = a.documentos[0];
  return {
    id: a.id,
    nombre: a.nombre,
    ...(conDni && { dni: a.dni }),
    tieneFoto: a.fotoArchivoId !== null,
    activo: a.bajaEn === null,
    bajaEn: a.bajaEn?.toISOString() ?? null,
    art: art
      ? {
          id: art.id,
          vencimiento: aDia(art.vencimiento),
          vigente: vigente(aDia(art.vencimiento), hoy),
        }
      : null,
    version: a.version,
  };
}

/** Cambio de CBU con los valores completos: Administración y el titular. */
export function cambioCbuVista(c: CambioCbu) {
  return {
    id: c.id,
    legajoId: c.legajoId,
    cbuAnterior: c.cbuAnterior,
    aliasAnterior: c.aliasAnterior,
    cbuNuevo: c.cbuNuevo,
    aliasNuevo: c.aliasNuevo,
    estado: c.estado,
    solicitadoPor: c.solicitadoPor,
    solicitadoEn: c.createdAt.toISOString(),
    resueltoPor: c.resueltoPor,
    resueltoEn: c.resueltoEn?.toISOString() ?? null,
    motivoRechazo: c.motivoRechazo,
  };
}

/** Administración y el titular: todo, sensibles incluidos; sin calificación (CA-5.2). */
export function legajoCompleto(
  l: LegajoConRelaciones,
  hoy: string,
  historial: Historial = null,
) {
  const pendiente = l.cambiosCbu[0];
  return {
    ...base(l, hoy),
    historial,
    dni: l.dni,
    fechaNacimiento: aDiaONull(l.fechaNacimiento),
    cuit: l.cuit,
    cbu: l.cbu,
    alias: l.aliasCbu,
    documentos: l.documentos.map((d) => documentoVista(d, hoy, true)),
    ayudantes: l.ayudantes.map((a) => ayudanteVista(a, hoy, true)),
    cambioCbuPendiente: pendiente ? cambioCbuVista(pendiente) : null,
  };
}

/**
 * Arquitecta (CA-1.7, H11): sin DNI, CUIT, CBU, alias ni fecha de nacimiento
 * (las claves no van), documentos sin archivo, ayudantes sin DNI, con la
 * calificación promedio (CA-5.2).
 */
export function legajoParaArquitecta(
  l: LegajoConRelaciones,
  hoy: string,
  calificacion: string | null,
  historial: Historial = null,
) {
  return {
    ...base(l, hoy),
    historial,
    documentos: l.documentos.map((d) => documentoVista(d, hoy, false)),
    ayudantes: l.ayudantes.map((a) => ayudanteVista(a, hoy, false)),
    calificacion,
  };
}

/**
 * Fila de la lista (CA-1.6): cuenta, gremios, habilitación y faltantes, más
 * los documentos vencidos o que vencen en `diasPorVencer` días (también los de
 * ayudantes activos). Sin datos sensibles: la ven Administración y la Arquitecta.
 */
export function resumenLegajo(
  l: LegajoConRelaciones,
  hoy: string,
  diasPorVencer: number,
) {
  const limite = masDias(hoy, diasPorVencer);
  const aVer = (vencimiento: string) => vencimiento <= limite;
  const documentos = [
    ...l.documentos.map((d) => ({
      id: d.id,
      tipo: d.tipo,
      vencimiento: aDia(d.vencimiento),
      ayudante: null,
    })),
    ...l.ayudantes
      .filter((a) => a.bajaEn === null)
      .flatMap((a) =>
        a.documentos.map((d) => ({
          id: d.id,
          tipo: 'ART' as const,
          vencimiento: aDia(d.vencimiento),
          ayudante: { id: a.id, nombre: a.nombre },
        })),
      ),
  ]
    .filter((d) => aVer(d.vencimiento))
    .map((d) => ({ ...d, vencido: !vigente(d.vencimiento, hoy) }));
  const b = base(l, hoy);
  return {
    id: l.id,
    usuario: {
      id: b.usuario.id,
      nombre: b.usuario.nombre,
      apellido: b.usuario.apellido,
      email: b.usuario.email,
      perfil: b.usuario.perfil,
      estado: b.usuario.estado,
    },
    gremios: b.gremios,
    habilitado: b.habilitado,
    motivos: b.motivos,
    faltantes: b.faltantes,
    documentos,
  };
}

export type ResumenLegajo = ReturnType<typeof resumenLegajo>;

/** CA-1.6: incompleto o con algún documento vencido o por vencer. */
export const esPendiente = (r: ResumenLegajo) =>
  r.faltantes.length > 0 || r.documentos.length > 0;
