import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { Obra } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { PermisosGuard } from '../permisos/permisos.guard.js';
import { AccesoObras } from '../obras/acceso.js';
import type { RolDiseno } from './dominio/estados.js';

/** Estados de la obra en los que el diseño se puede escribir (plan §4). */
export const ESTADOS_CON_ESCRITURA = [
  'PENDIENTE_DE_INICIO',
  'EN_CURSO',
  'SUSPENDIDA',
] as const;

export function rolDe(u: UsuarioActual): RolDiseno | null {
  switch (u.perfil) {
    case 'ARQUITECTA':
      return 'ARQ';
    case 'DISENADOR':
      return 'DIS';
    case 'CLIENTE':
    case 'CONTACTO':
      return 'CLI';
    default:
      return null;
  }
}

/**
 * Alcance del diseño (Constitución II): el de la obra (005), solo en obras con
 * diseño y solo para Arq, su Dis, el cliente y sus contactos (el contacto Solo
 * lectura lo recorta la matriz). El cliente nunca ve una versión que no le
 * llegó ni un marcador interno: para él no existen (404).
 */
@Injectable()
export class AccesoDiseno {
  constructor(
    private readonly prisma: PrismaService,
    private readonly obras: AccesoObras,
    private readonly permisos: PermisosGuard,
  ) {}

  /**
   * Escribir en la matriz (permisos.md): el Diseñador edita (E); la
   * Arquitecta y el cliente deciden (A). El contacto Solo lectura no escribe.
   * Para los endpoints que comparten perfiles (hilos, observaciones, adjuntos).
   */
  async exigirEscribir(u: UsuarioActual, rol: RolDiseno): Promise<void> {
    if (!(await this.permiteEscribir(u, rol)))
      throw new ErrorNegocio('SIN_PERMISO');
  }

  /** El contacto Solo lectura mira pero no escribe (001 RF-8). */
  permiteEscribir(u: UsuarioActual, rol: RolDiseno): Promise<boolean> {
    const accion = rol === 'DIS' ? 'EDITAR' : 'APROBAR';
    return this.permisos.permite(u, { recurso: 'diseno', accion });
  }

  /** Para la web: si mostrar las acciones (permiso y obra que admite cambios). */
  async puedeEscribir(
    u: UsuarioActual,
    rol: RolDiseno,
    obra: Pick<Obra, 'estado'>,
  ): Promise<boolean> {
    return (
      (ESTADOS_CON_ESCRITURA as readonly string[]).includes(obra.estado) &&
      (await this.permiteEscribir(u, rol))
    );
  }

  async obra(u: UsuarioActual, obraId: string) {
    const rol = rolDe(u);
    if (!rol) throw new ErrorNegocio('NO_ENCONTRADO');
    const obra = await this.obras.obra(u, obraId);
    if (!obra.tieneDiseno) throw new ErrorNegocio('NO_ENCONTRADO');
    return { obra, rol };
  }

  /** Para escribir: la obra no terminó ni se canceló. */
  exigirEscritura(obra: Pick<Obra, 'estado'>): void {
    if (!(ESTADOS_CON_ESCRITURA as readonly string[]).includes(obra.estado))
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'La obra ya no admite cambios en el diseño',
      );
  }

  exigirRol(rol: RolDiseno, ...permitidos: RolDiseno[]): void {
    if (!permitidos.includes(rol)) throw new ErrorNegocio('SIN_PERMISO');
  }

  async version(u: UsuarioActual, versionId: string) {
    const v = await this.prisma.versionDiseno.findUnique({
      where: { id: versionId },
      include: { ambiente: true },
    });
    if (!v) throw new ErrorNegocio('NO_ENCONTRADO');
    const { obra, rol } = await this.obra(u, v.obraId);
    if (rol === 'CLI' && !v.publicadaEn)
      throw new ErrorNegocio('NO_ENCONTRADO');
    return { version: v, obra, rol };
  }

  async marcador(u: UsuarioActual, marcadorId: string) {
    const m = await this.prisma.marcadorDiseno.findUnique({
      where: { id: marcadorId },
    });
    if (!m) throw new ErrorNegocio('NO_ENCONTRADO');
    const r = await this.version(u, m.versionId);
    if (r.rol === 'CLI' && m.interno) throw new ErrorNegocio('NO_ENCONTRADO');
    return { marcador: m, ...r };
  }
}
