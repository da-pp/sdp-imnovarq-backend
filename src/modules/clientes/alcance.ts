import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { PermisosService } from '../permisos/permisos.service.js';

/**
 * Hasta dónde ve una ficha quien pasó el permiso LEER de la matriz
 * (permisos.md, Clientes, citas, relevamiento):
 * - COMPLETO: quien edita (la Arquitecta): todo.
 * - PROPIO: el cliente y sus contactos, solo sus fichas.
 * - FICHA: el resto con lectura (Administración): datos de contacto y fiscales.
 */
export type Nivel = 'COMPLETO' | 'PROPIO' | 'FICHA';

@Injectable()
export class AlcanceClientes {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permisos: PermisosService,
  ) {}

  /** Ids de las fichas propias del cliente o del contacto. */
  async propias(u: UsuarioActual): Promise<string[]> {
    if (u.perfil === 'CLIENTE') {
      const c = await this.prisma.cliente.findUnique({
        where: { usuarioId: u.id },
        select: { id: true },
      });
      return c ? [c.id] : [];
    }
    if (u.perfil === 'CONTACTO') {
      // Solo los vínculos vigentes: uno revocado no da acceso (H21).
      const vinculos = await this.prisma.contactoAdicional.findMany({
        where: { usuarioId: u.id, estado: 'ACTIVO' },
        select: { clienteId: true },
      });
      return vinculos.map((v) => v.clienteId);
    }
    return [];
  }

  async general(u: UsuarioActual): Promise<Nivel> {
    if (u.perfil === 'CLIENTE' || u.perfil === 'CONTACTO') return 'PROPIO';
    return (await this.permisos.permite(
      u.perfil,
      'clientes-citas-relevamiento',
      'EDITAR',
    ))
      ? 'COMPLETO'
      : 'FICHA';
  }

  /** Nivel sobre una ficha; si es ajena para el cliente o el contacto, 404. */
  async de(u: UsuarioActual, clienteId: string): Promise<Nivel> {
    const nivel = await this.general(u);
    if (nivel === 'PROPIO' && !(await this.propias(u)).includes(clienteId))
      throw new ErrorNegocio('NO_ENCONTRADO');
    return nivel;
  }

  /** Las rutas de citas, agenda y relevamientos: Administración no (solo la ficha). */
  async exigirMasQueFicha(u: UsuarioActual): Promise<Nivel> {
    const nivel = await this.general(u);
    if (nivel === 'FICHA') throw new ErrorNegocio('SIN_PERMISO');
    return nivel;
  }
}
