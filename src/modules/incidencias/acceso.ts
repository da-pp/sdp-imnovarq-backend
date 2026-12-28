// Spec 015 (plan §4, §6.6, RF-6): quién ve y opera cada incidencia. Primero
// el rol en la incidencia (visibilidad.ts): si no tiene ninguno, 404. Después
// el alcance de la obra de la 005 (obra ajena = 404), salvo para el
// contratista: a él le alcanza con ser autor o responsable aunque ya no tenga
// alcance en la obra (tarea todavía Asignada o reasignada, T016 R1).
import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { Obra, Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { AccesoObras, esCliente } from '../obras/acceso.js';
import { PermisosGuard } from '../permisos/permisos.guard.js';
import type { RolIncidencia } from './dominio/estados.js';
import { rolesEnIncidencia } from './dominio/visibilidad.js';

type Tx = Prisma.TransactionClient;

/** Perfiles de la ruta interna (H1): el resto ya lo corta la matriz. */
export function exigirInterno(u: UsuarioActual) {
  if (
    u.perfil !== 'ARQUITECTA' &&
    u.perfil !== 'ADMINISTRACION' &&
    u.perfil !== 'CONTRATISTA'
  )
    throw new ErrorNegocio('SIN_PERMISO');
}

/** Rutas de reclamos (H1): solo el cliente y sus contactos. */
export function exigirCliente(u: UsuarioActual) {
  if (!esCliente(u)) throw new ErrorNegocio('SIN_PERMISO');
}

export function exigirArquitecta(u: UsuarioActual) {
  if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
}

const SELECT_ACCESO = {
  id: true,
  obraId: true,
  abiertaPor: true,
  responsableId: true,
  deCliente: true,
  visibleCliente: true,
} as const;

/**
 * H4: tarea de la obra con la asignación vigente del contratista sin cerrar,
 * ni cancelada ni pagada; si no, 404 (no es suya).
 */
export async function tareaDelContratista(
  tx: Tx,
  u: UsuarioActual,
  tareaId: string,
  obraId: string,
) {
  const t = await tx.tarea.findUnique({
    where: { id: tareaId },
    include: {
      asignacionVigente: { select: { contratistaId: true, cerradaEn: true } },
    },
  });
  if (
    !t ||
    t.obraId !== obraId ||
    t.estado === 'CANCELADA' ||
    t.estado === 'PAGADA' ||
    t.asignacionVigente?.contratistaId !== u.id ||
    t.asignacionVigente.cerradaEn !== null
  )
    throw new ErrorNegocio('NO_ENCONTRADO');
  return t;
}

/** H4: la tarea que elige la Arquitecta es de la obra y no está Planificada ni Cancelada. */
export async function tareaDeLaObra(tx: Tx, tareaId: string, obraId: string) {
  const t = await tx.tarea.findUnique({
    where: { id: tareaId },
    select: { id: true, obraId: true, estado: true },
  });
  if (
    !t ||
    t.obraId !== obraId ||
    t.estado === 'PLANIFICADA' ||
    t.estado === 'CANCELADA'
  )
    throw new ErrorNegocio('TAREA_INVALIDA');
  return t;
}

@Injectable()
export class AccesoIncidencias {
  constructor(
    private readonly prisma: PrismaService,
    private readonly obras: AccesoObras,
    private readonly permisos: PermisosGuard,
  ) {}

  /** La obra con el alcance de la 005: ajena o inexistente, 404. */
  obra(u: UsuarioActual, obraId: string): Promise<Obra> {
    return this.obras.obra(u, obraId);
  }

  /**
   * Filtro de obras de la bandeja: el alcance de la 005, salvo el contratista,
   * que ya queda acotado a las que abrió o tiene asignadas (T016 R1).
   */
  async filtroObras(u: UsuarioActual): Promise<Prisma.ObraWhereInput> {
    return u.perfil === 'CONTRATISTA' ? {} : this.obras.filtro(u);
  }

  /**
   * La obra de una incidencia en la que `u` ya tiene rol: el contratista no
   * necesita el alcance de la 005 (T016 R1); el resto, sí.
   */
  obraDeIncidencia(u: UsuarioActual, obraId: string): Promise<Obra> {
    return u.perfil === 'CONTRATISTA'
      ? this.prisma.obra.findUniqueOrThrow({ where: { id: obraId } })
      : this.obras.obra(u, obraId);
  }

  private async conRoles(u: UsuarioActual, id: string) {
    const inc = await this.prisma.incidencia.findUnique({
      where: { id },
      select: SELECT_ACCESO,
    });
    if (!inc) throw new ErrorNegocio('NO_ENCONTRADO');
    const roles: RolIncidencia[] = rolesEnIncidencia(u, inc);
    if (roles.length === 0) throw new ErrorNegocio('NO_ENCONTRADO');
    const obra = await this.obraDeIncidencia(u, inc.obraId);
    return { incidenciaId: inc.id, obra, roles };
  }

  /** Ruta interna: Arquitecta, responsable o autor (CA-6.4). */
  interna(u: UsuarioActual, id: string) {
    exigirInterno(u);
    return this.conRoles(u, id);
  }

  /** Ruta de reclamos: los de su lado o los visibles (CA-6.1 a CA-6.3). */
  reclamo(u: UsuarioActual, id: string) {
    exigirCliente(u);
    return this.conRoles(u, id);
  }

  /** `puedo.abrir` del cliente: la matriz (el contacto Solo lectura no edita). */
  puedeReclamar(u: UsuarioActual) {
    return this.permisos.permite(u, {
      recurso: 'reclamos-cliente',
      accion: 'EDITAR',
    });
  }
}
