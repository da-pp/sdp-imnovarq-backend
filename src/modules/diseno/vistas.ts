// Spec 008: de las filas a las respuestas, recortadas por perfil.
import type {
  AmbienteDiseno,
  MarcadorDiseno,
  MensajeMarcador,
  VersionDiseno,
} from '../../generated/prisma/client.js';
import type { RolDiseno } from './dominio/estados.js';

export const nombreDe = (u: { nombre: string; apellido?: string | null }) =>
  [u.nombre, u.apellido].filter(Boolean).join(' ');

export function versionCorta(
  v: VersionDiseno & { ambiente: Pick<AmbienteDiseno, 'nombre'> },
) {
  return {
    id: v.id,
    ambienteId: v.ambienteId,
    ambiente: v.ambiente.nombre,
    numero: v.numero,
    titulo: v.titulo,
    estado: v.estado,
    publicadaEn: v.publicadaEn?.toISOString() ?? null,
    listaParaAprobar: v.listaParaAprobarEn !== null,
    version: v.version,
  };
}

/** Lo que el perfil ve de las versiones (Const. II). */
export const filtroPorRol = (rol: RolDiseno) =>
  rol === 'CLI' ? { publicadaEn: { not: null } } : {};

export const rotulo = (m: Pick<MarcadorDiseno, 'interno' | 'numero'>) =>
  m.interno ? `I-${m.numero}` : String(m.numero);

export function marcadorConHilo(
  m: MarcadorDiseno & {
    versionDiseno: Pick<VersionDiseno, 'numero'>;
    archivoVersion: { archivoId: string };
    mensajes: MensajeMarcador[];
  },
  nombres: Map<string, string>,
) {
  return {
    id: m.id,
    versionId: m.versionId,
    versionNumero: m.versionDiseno.numero,
    ambienteId: m.ambienteId,
    archivoId: m.archivoVersion.archivoId,
    pagina: m.pagina,
    x: Number(m.x),
    y: Number(m.y),
    numero: m.numero,
    rotulo: rotulo(m),
    interno: m.interno,
    estado: m.estado,
    resueltoEnVersionId: m.resueltoEnVersionId,
    version: m.version,
    mensajes: m.mensajes.map((x) => ({
      id: x.id,
      autorId: x.autorId,
      autor: nombres.get(x.autorId) ?? '',
      texto: x.texto,
      adjuntoId: x.adjuntoArchivoId,
      createdAt: x.createdAt.toISOString(),
    })),
  };
}

export const INCLUIR_HILO = {
  versionDiseno: { select: { numero: true } },
  archivoVersion: { select: { archivoId: true } },
  mensajes: {
    orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
  },
};

/** Nombres de los autores de los hilos (los mensajes no tienen relación con usuarios). */
export async function nombresDeAutores(
  prisma: {
    usuario: {
      findMany(a: {
        where: { id: { in: string[] } };
        select: { id: true; nombre: true; apellido: true };
      }): Promise<{ id: string; nombre: string; apellido: string | null }[]>;
    };
  },
  marcadores: { mensajes: { autorId: string }[] }[],
): Promise<Map<string, string>> {
  const ids = [
    ...new Set(marcadores.flatMap((m) => m.mensajes.map((x) => x.autorId))),
  ];
  if (!ids.length) return new Map();
  const us = await prisma.usuario.findMany({
    where: { id: { in: ids } },
    select: { id: true, nombre: true, apellido: true },
  });
  return new Map(us.map((u) => [u.id, nombreDe(u)]));
}
