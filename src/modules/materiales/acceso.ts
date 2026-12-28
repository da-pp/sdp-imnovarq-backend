import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { Obra } from '../../generated/prisma/client.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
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
    private readonly prisma: PrismaService,
  ) {}

  /**
   * CA-4.1 (T027): quién marca la recepción. La Arquitecta siempre; el
   * contratista que recibe o que tiene tareas en la entrega; el cliente o su
   * contacto si recibe el cliente o es su compra directa (la matriz recorta
   * al contacto de Solo lectura). null: no puede.
   */
  async rolReceptor(
    u: UsuarioActual,
    e: {
      id: string;
      obraId: string;
      tipo: string;
      recibe: string;
      receptorUsuarioId: string | null;
    },
  ): Promise<RolMateriales | null> {
    if (u.perfil === 'ARQUITECTA') return 'ARQ';
    if (u.perfil === 'CONTRATISTA') {
      if (e.receptorUsuarioId === u.id) return 'CONT';
      const suyas = await this.prisma.entregaMaterialPedido.count({
        where: {
          entregaId: e.id,
          pedido: {
            tarea: {
              asignacionVigente: { contratistaId: u.id, cerradaEn: null },
            },
          },
        },
      });
      return suyas > 0 ? 'CONT' : null;
    }
    if (
      (u.perfil === 'CLIENTE' || u.perfil === 'CONTACTO') &&
      (e.recibe === 'CLIENTE' || e.tipo === 'DIRECTA')
    ) {
      const ok = await this.obras.obra(u, e.obraId).then(
        () => true,
        () => false,
      );
      return ok ? 'CLI' : null;
    }
    return null;
  }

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
