import { Inject, Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { Obra } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { AlcanceClientes } from '../clientes/alcance.js';
import {
  TAREAS_ASIGNADAS,
  type TareasAsignadasPort,
} from './puertos/puertos.js';

export const esCliente = (u: UsuarioActual) =>
  u.perfil === 'CLIENTE' || u.perfil === 'CONTACTO';

/**
 * Alcance de las obras sobre la matriz (Constitución II): la Arquitecta y
 * Administración ven todas; el diseñador, las suyas; el cliente y sus
 * contactos, las de sus fichas; el contratista, donde tiene tareas (007).
 * Una obra fuera del alcance es 404, como si no existiera.
 */
@Injectable()
export class AccesoObras {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceClientes,
    @Inject(TAREAS_ASIGNADAS) private readonly tareas: TareasAsignadasPort,
  ) {}

  async obra(u: UsuarioActual, obraId: string): Promise<Obra> {
    const obra = await this.prisma.obra.findUnique({ where: { id: obraId } });
    if (!obra || !(await this.alcanza(u, obra)))
      throw new ErrorNegocio('NO_ENCONTRADO');
    return obra;
  }

  private async alcanza(u: UsuarioActual, obra: Obra): Promise<boolean> {
    switch (u.perfil) {
      case 'ARQUITECTA':
      case 'ADMINISTRACION':
        return true;
      case 'DISENADOR':
        return obra.disenadorId === u.id;
      case 'CLIENTE':
      case 'CONTACTO':
        return (await this.alcance.propias(u)).includes(obra.clienteId);
      case 'CONTRATISTA':
        return (await this.tareas.obrasDeContratista(u.id)).includes(obra.id);
      default:
        return false;
    }
  }

  /** Filtro de listas con el mismo alcance. */
  async filtro(u: UsuarioActual) {
    switch (u.perfil) {
      case 'ARQUITECTA':
      case 'ADMINISTRACION':
        return {};
      case 'DISENADOR':
        return { disenadorId: u.id };
      case 'CLIENTE':
      case 'CONTACTO':
        return { clienteId: { in: await this.alcance.propias(u) } };
      case 'CONTRATISTA':
        return { id: { in: await this.tareas.obrasDeContratista(u.id) } };
      default:
        return { id: { in: [] } };
    }
  }
}
