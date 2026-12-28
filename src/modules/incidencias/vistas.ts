// Spec 015 (plan §6.6, RF-6, regla 3): proyecciones de la incidencia por rol.
// Nunca modelos de Prisma. El cliente no recibe responsable, tarea,
// criticidad, autor, contactos externos, comentarios internos ni presupuesto.
import type { Prisma } from '../../generated/prisma/client.js';
import { type RolIncidencia, transicionIncidencia } from './dominio/estados.js';
import { obraAdmiteApertura, obraAdmiteGestion } from './dominio/reglas.js';
import { vistaPara } from './dominio/visibilidad.js';

const persona = {
  select: { id: true, nombre: true, apellido: true, perfil: true },
} as const;

export const INCLUDE_RESUMEN = {
  obra: { select: { id: true, nombre: true, estado: true } },
  tarea: { select: { id: true, titulo: true } },
  responsable: persona,
} satisfies Prisma.IncidenciaInclude;

export const INCLUDE_DETALLE = {
  ...INCLUDE_RESUMEN,
  autor: persona,
  presupuestoAdicional: { select: { id: true, numero: true, estado: true } },
  fotos: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
  eventos: {
    include: {
      responsable: persona,
      usuario: { select: { nombre: true, apellido: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  contactosExternos: {
    include: {
      contactoExterno: {
        select: {
          id: true,
          nombre: true,
          rol: true,
          telefono: true,
          email: true,
        },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { contactoExternoId: 'asc' }],
  },
} satisfies Prisma.IncidenciaInclude;

export const INCLUDE_CLIENTE = {
  fotos: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
  eventos: {
    where: { comentarioVisible: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.IncidenciaInclude;

export type IncidenciaResumen = Prisma.IncidenciaGetPayload<{
  include: typeof INCLUDE_RESUMEN;
}>;
export type IncidenciaDetalle = Prisma.IncidenciaGetPayload<{
  include: typeof INCLUDE_DETALLE;
}>;
export type IncidenciaCliente = Prisma.IncidenciaGetPayload<{
  include: typeof INCLUDE_CLIENTE;
}>;

const nombreDe = (u: { nombre: string; apellido: string }) =>
  [u.nombre, u.apellido].filter(Boolean).join(' ');

const personaVista = (
  u: { id: string; nombre: string; apellido: string; perfil: string } | null,
) => (u ? { id: u.id, nombre: nombreDe(u), perfil: u.perfil } : null);

/** Descripción de las listas, recortada a 200 (plan §6.6). */
const recortar = (s: string, max = 200) =>
  s.length <= max ? s : `${s.slice(0, max - 1)}…`;

/** Orden de las listas: criticidad descendente y fecha de alta. */
const PESO = { CRITICA: 0, ALTA: 1, MEDIA: 2, BAJA: 3 } as const;
export const porCriticidad = (
  a: { criticidad: keyof typeof PESO; createdAt: Date; id: string },
  b: { criticidad: keyof typeof PESO; createdAt: Date; id: string },
) =>
  PESO[a.criticidad] - PESO[b.criticidad] ||
  a.createdAt.getTime() - b.createdAt.getTime() ||
  a.id.localeCompare(b.id);

/** Resumen de las listas del estudio; `visibleCliente` solo para la Arquitecta. */
export function resumenVista(i: IncidenciaResumen, arquitecta: boolean) {
  return {
    id: i.id,
    tipo: i.tipo,
    criticidad: i.criticidad,
    descripcion: recortar(i.descripcion),
    estado: i.estado,
    obra: { id: i.obra.id, nombre: i.obra.nombre },
    tarea: i.tarea ? { id: i.tarea.id, titulo: i.tarea.titulo } : null,
    responsable: personaVista(i.responsable),
    ...(arquitecta && { visibleCliente: i.visibleCliente }),
    deCliente: i.deCliente,
    creadaEn: i.createdAt.toISOString(),
    actualizadaEn: i.updatedAt.toISOString(),
  };
}

/** Lo común del detalle para la Arquitecta, el responsable y el autor. */
function detalleComun(i: IncidenciaDetalle) {
  return {
    id: i.id,
    tipo: i.tipo,
    criticidad: i.criticidad,
    descripcion: i.descripcion,
    estado: i.estado,
    obra: { id: i.obra.id, nombre: i.obra.nombre },
    tarea: i.tarea ? { id: i.tarea.id, titulo: i.tarea.titulo } : null,
    responsable: personaVista(i.responsable),
    deCliente: i.deCliente,
    abiertaPor: personaVista(i.autor)!,
    contactosExternos: i.contactosExternos.map((c) => ({
      id: c.contactoExterno.id,
      nombre: c.contactoExterno.nombre,
      rol: c.contactoExterno.rol,
      telefono: c.contactoExterno.telefono,
      email: c.contactoExterno.email,
    })),
    fotos: i.fotos.map((f) => ({
      id: f.archivoId,
      momento: f.momento,
      subidaEn: f.createdAt.toISOString(),
    })),
    historial: i.eventos.map((e) => ({
      accion: e.accion,
      de: e.de,
      a: e.a,
      comentario: e.comentario,
      comentarioVisible: e.comentarioVisible,
      responsable: e.responsable
        ? { id: e.responsable.id, nombre: nombreDe(e.responsable) }
        : null,
      usuario: e.usuario ? { nombre: nombreDe(e.usuario) } : null,
      fecha: e.createdAt.toISOString(),
    })),
    migrada: i.migrada,
    version: i.version,
    creadaEn: i.createdAt.toISOString(),
    actualizadaEn: i.updatedAt.toISOString(),
  };
}

const puede = (
  i: IncidenciaDetalle,
  accion: Parameters<typeof transicionIncidencia>[1],
  roles: readonly RolIncidencia[],
) =>
  obraAdmiteGestion(i.obra.estado) &&
  transicionIncidencia(i.estado, accion, roles).ok;

/** Detalle de la Arquitecta: todo, con sus acciones (plan §6.6). */
export function detalleArquitecta(
  i: IncidenciaDetalle,
  roles: readonly RolIncidencia[],
) {
  return {
    ...detalleComun(i),
    visibleCliente: i.visibleCliente,
    presupuestoAdicional: i.presupuestoAdicional
      ? {
          id: i.presupuestoAdicional.id,
          numero: i.presupuestoAdicional.numero,
          estado: i.presupuestoAdicional.estado,
        }
      : null,
    puedo: {
      asignar: puede(i, 'ASIGNAR', roles),
      resolver: puede(i, 'RESOLVER', roles),
      cerrar: puede(i, 'CERRAR', roles),
      reabrir: puede(i, 'REABRIR', roles),
      editar: obraAdmiteGestion(i.obra.estado),
      generarAdicional:
        i.tipo === 'PROBLEMA_TECNICO' && obraAdmiteApertura(i.obra.estado),
      suspenderObra: i.criticidad === 'CRITICA' && i.obra.estado === 'EN_CURSO',
    },
  };
}

/** Detalle del responsable o el autor: sin visibilidad, adicional ni acciones de la Arquitecta. */
export function detalleInterno(
  i: IncidenciaDetalle,
  roles: readonly RolIncidencia[],
) {
  return {
    ...detalleComun(i),
    puedo: { resolver: puede(i, 'RESOLVER', roles) },
  };
}

/** Detalle según el rol (la ruta interna). */
export function detalleSegunRol(
  i: IncidenciaDetalle,
  roles: readonly RolIncidencia[],
) {
  return vistaPara(roles) === 'ARQ'
    ? detalleArquitecta(i, roles)
    : detalleInterno(i, roles);
}

/** CA-6.5: lo que ve el cliente; `propio` = un reclamo de su lado (H10). */
export function vistaCliente(i: IncidenciaCliente) {
  return {
    id: i.id,
    tipo: i.tipo,
    descripcion: i.descripcion,
    estado: i.estado,
    creadaEn: i.createdAt.toISOString(),
    resueltaEn: i.resueltaEn?.toISOString() ?? null,
    cerradaEn: i.cerradaEn?.toISOString() ?? null,
    propio: i.deCliente,
    fotos: i.fotos.map((f) => ({ id: f.archivoId, momento: f.momento })),
    comentarios: i.eventos
      .filter((e) => e.comentarioVisible && e.comentario)
      .map((e) => ({
        texto: e.comentario!,
        fecha: e.createdAt.toISOString(),
      })),
  };
}
