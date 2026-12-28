import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';

/** Quién mira el legajo (plan §6.5). */
export type MiradaLegajo = 'ADM' | 'ARQ' | 'TITULAR';

export const esUuid = (v: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** Solo Administración escribe legajos, documentos y ayudantes (regla 4). */
export function exigirAdministracion(u: UsuarioActual) {
  if (u.perfil !== 'ADMINISTRACION') throw new ErrorNegocio('SIN_PERMISO');
}

/**
 * Alcance de legajos (Constitución II, plan §4): Administración todos; la
 * Arquitecta todos, en lectura; el titular el suyo. Lo demás es 404 (Sis y el
 * cliente los corta la matriz).
 */
@Injectable()
export class AccesoLegajos {
  constructor(private readonly prisma: PrismaService) {}

  mirada(u: UsuarioActual, usuarioId: string): MiradaLegajo | null {
    if (u.perfil === 'ADMINISTRACION') return 'ADM';
    if (u.perfil === 'ARQUITECTA') return 'ARQ';
    return u.id === usuarioId ? 'TITULAR' : null;
  }

  /** Legajo que `u` alcanza, con su mirada. */
  async legajo(u: UsuarioActual, legajoId: string) {
    const l = esUuid(legajoId)
      ? await this.prisma.legajo.findUnique({
          where: { id: legajoId },
          include: { usuario: { select: { perfil: true } } },
        })
      : null;
    const mirada = l && this.mirada(u, l.usuarioId);
    if (!l || !mirada) throw new ErrorNegocio('NO_ENCONTRADO');
    return { legajo: l, mirada };
  }

  /** Legajo para escribir: Administración (403 para los demás), 404 si no existe. */
  async deAdministracion(u: UsuarioActual, legajoId: string) {
    exigirAdministracion(u);
    return (await this.legajo(u, legajoId)).legajo;
  }

  /** Legajo del titular que actúa (mi legajo). */
  async propio(u: UsuarioActual) {
    if (u.perfil !== 'CONTRATISTA' && u.perfil !== 'DISENADOR')
      throw new ErrorNegocio('SIN_PERMISO');
    const l = await this.prisma.legajo.findUnique({
      where: { usuarioId: u.id },
    });
    if (!l) throw new ErrorNegocio('NO_ENCONTRADO');
    return l;
  }
}
