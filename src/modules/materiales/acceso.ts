import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { Obra } from '../../generated/prisma/client.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { AccesoObras } from '../obras/acceso.js';
import { AccesoTareas } from '../tareas/acceso.js';
import type { RolMateriales } from './dominio/estados.js';

/** Estados de la obra en los que se cargan pedidos, compras y entregas (plan §4). */
export const ESTADOS_CON_ESCRITURA = [
  'PENDIENTE_DE_INICIO',
  'EN_CURSO',
  'SUSPENDIDA',
] as const;

export function rolDe(u: UsuarioActual): RolMateriales | null {
  switch (u.perfil) {
    case 'ARQUITECTA':
      return 'ARQ';
    case 'CONTRATISTA':
      return 'CONT';
    case 'CLIENTE':
    case 'CONTACTO':
      return 'CLI';
    default:
      return null;
  }
}

export function exigirObraAbierta(obra: Pick<Obra, 'estado'>) {
  if (!(ESTADOS_CON_ESCRITURA as readonly string[]).includes(obra.estado))
    throw new ErrorNegocio(
      'TRANSICION_INVALIDA',
      'La obra no admite cambios de materiales en este estado',
    );
}

/**
 * Alcance de materiales (Constitución II, plan §6.4). Fuera de alcance es 404:
 * - Arquitecta: todo.
 * - Administración: compras y entregas de cualquier obra, en lectura.
 * - Contratista: pedidos y entregas de sus tareas (las de la 007) o donde recibe.
 * - Cliente y contacto: sus compras directas y las entregas donde recibe.
 * - Diseñador y Sis: nada (lo corta la matriz).
 */
@Injectable()
export class AccesoMateriales {
  constructor(
    private readonly obras: AccesoObras,
    private readonly tareas: AccesoTareas,
  ) {}

  /** Obra para la Arquitecta. */
  async obraDeArquitecta(u: UsuarioActual, obraId: string) {
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    return this.obras.obra(u, obraId);
  }

  /** Obra que `u` alcanza (005). */
  obra(u: UsuarioActual, obraId: string) {
    return this.obras.obra(u, obraId);
  }

  /** Tarea del contratista que actúa (007), con su obra. */
  tareaDelContratista(u: UsuarioActual, tareaId: string) {
    return this.tareas.delContratista(u, tareaId);
  }

  /** Tarea que `u` alcanza: la Arquitecta o el contratista. */
  async tarea(u: UsuarioActual, tareaId: string) {
    if (u.perfil !== 'ARQUITECTA' && u.perfil !== 'CONTRATISTA')
      throw new ErrorNegocio('NO_ENCONTRADO');
    return this.tareas.tarea(u, tareaId);
  }
}
