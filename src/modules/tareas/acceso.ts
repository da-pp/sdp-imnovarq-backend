import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import type { EstadoTarea } from './dominio/estados.js';

/**
 * Alcance de una tarea por perfil (Constitución II, plan §3-II). Fuera de
 * alcance es 404, como si no existiera:
 * - Arquitecta: todas.
 * - Contratista: las enviadas a él y vigentes (no Planificada ni Cancelada).
 * - Administración: solo Aprobada o Pagada, para pagarlas.
 * - Resto: ninguna (el cliente ve el avance y la galería, nunca tareas).
 */
@Injectable()
export class AccesoTareas {
  constructor(private readonly prisma: PrismaService) {}

  /** Tarea con su obra, si `u` la alcanza. */
  async tarea(u: UsuarioActual, tareaId: string) {
    const t = await this.prisma.tarea.findUnique({
      where: { id: tareaId },
      include: { obra: true },
    });
    if (!t || !alcanza(u, t)) throw new ErrorNegocio('NO_ENCONTRADO');
    return t;
  }

  /** Para escribir: solo la Arquitecta (403 para quien la ve sin poder editarla). */
  async deArquitecta(u: UsuarioActual, tareaId: string) {
    const t = await this.tarea(u, tareaId);
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    return t;
  }

  /** Para actuar como contratista sobre su tarea. */
  async delContratista(u: UsuarioActual, tareaId: string) {
    const t = await this.tarea(u, tareaId);
    if (u.perfil !== 'CONTRATISTA') throw new ErrorNegocio('SIN_PERMISO');
    return t;
  }
}

export function alcanza(
  u: UsuarioActual,
  t: { estado: EstadoTarea; contratistaPrevistoId: string | null },
): boolean {
  switch (u.perfil) {
    case 'ARQUITECTA':
      return true;
    case 'CONTRATISTA':
      return (
        t.contratistaPrevistoId === u.id &&
        t.estado !== 'PLANIFICADA' &&
        t.estado !== 'CANCELADA'
      );
    case 'ADMINISTRACION':
      return t.estado === 'APROBADA' || t.estado === 'PAGADA';
    default:
      return false;
  }
}
