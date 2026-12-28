// Spec 013 (plan §4, §6.9): quién usa terminaciones. La Arquitecta, todo; el
// Diseñador de la obra, en lectura y sin precios (CA-2.5, H14); el cliente y
// sus contactos, sus obras, y eligen o comentan si son el titular o un
// contacto Completo. Administración no ve selecciones (H15): 403 aunque la
// matriz le dé lectura. Una obra ajena es 404 (Constitución II). Al
// Diseñador (y a cualquier perfil sin rol) se le revisa el rol antes que la
// obra.
import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { RelojPort } from '../../common/puertos.js';
import type { Obra, Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { AccesoCobros } from '../cobros/acceso.js';
import { esUuid } from '../legajos/acceso.js';
import { hoyDe } from '../legajos/vistas.js';
import { AccesoObras, esCliente } from '../obras/acceso.js';
import { PermisosGuard } from '../permisos/permisos.guard.js';
import type { RolTerminaciones } from './dominio/estados.js';

export { esCliente, esUuid };

export type Tx = Prisma.TransactionClient;

/** Rol en terminaciones: ARQ, DIS o CLI (cliente o contacto); el resto, null. */
export function rol(u: UsuarioActual): RolTerminaciones | null {
  if (u.perfil === 'ARQUITECTA') return 'ARQ';
  if (u.perfil === 'DISENADOR') return 'DIS';
  return esCliente(u) ? 'CLI' : null;
}

/** Crear, prorrogar, cancelar, reabrir, marcar la compra, visitas y lista. */
export function exigirArquitecta(u: UsuarioActual) {
  if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
}

/** Día de hoy en Argentina ("AAAA-MM-DD"). */
export const hoy = (reloj: RelojPort) => hoyDe(reloj);

@Injectable()
export class AccesoTerminaciones {
  constructor(
    private readonly prisma: PrismaService,
    private readonly obras: AccesoObras,
    private readonly cobros: AccesoCobros,
    private readonly permisos: PermisosGuard,
  ) {}

  /** La obra con el alcance de la 005 (ajena: 404); sin rol: 403. */
  obra(u: UsuarioActual, obraId: string): Promise<Obra> {
    if (rol(u) === null) throw new ErrorNegocio('SIN_PERMISO');
    if (!esUuid(obraId)) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.obras.obra(u, obraId);
  }

  /** La selección con su obra, con el alcance de la obra. */
  async seleccion(u: UsuarioActual, seleccionId: string) {
    if (rol(u) === null) throw new ErrorNegocio('SIN_PERMISO');
    const s = esUuid(seleccionId)
      ? await this.prisma.seleccion.findUnique({
          where: { id: seleccionId },
          select: { id: true, obraId: true },
        })
      : null;
    if (!s) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.obra(u, s.obraId);
  }

  /** La visita con su obra, con el alcance de la obra. */
  async visita(u: UsuarioActual, visitaId: string) {
    if (rol(u) === null) throw new ErrorNegocio('SIN_PERMISO');
    const v = esUuid(visitaId)
      ? await this.prisma.visitaCompras.findUnique({
          where: { id: visitaId },
          select: { id: true, obraId: true },
        })
      : null;
    if (!v) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.obra(u, v.obraId);
  }

  /**
   * Elegir y comentar (CA-2.1, N-060): perfil CLIENTE o CONTACTO y, si es
   * contacto, vigente con permiso Completo; si no, 403.
   */
  async exigirClienteQueDecide(u: UsuarioActual, clienteId: string) {
    if (!esCliente(u)) throw new ErrorNegocio('SIN_PERMISO');
    await this.cobros.exigirTitularOCompleto(u, clienteId);
  }

  /**
   * Si la matriz le da `catalogo-estudio-ventas/APROBAR` (con el recorte del
   * contacto): lo exige elegir (en el controlador) y comentar (T019, N-060).
   */
  aprueba(u: UsuarioActual): Promise<boolean> {
    return this.permisos.permite(u, {
      recurso: 'catalogo-estudio-ventas',
      accion: 'APROBAR',
    });
  }

  /** Comentar (CA-2.1, H16): quien decide y, además, con APROBAR en la matriz. */
  async exigirClienteQueComenta(u: UsuarioActual, clienteId: string) {
    await this.exigirClienteQueDecide(u, clienteId);
    if (!(await this.aprueba(u))) throw new ErrorNegocio('SIN_PERMISO');
  }

  /** `exigirClienteQueDecide` como booleano (para `puedo`). */
  puedeDecidir(u: UsuarioActual, clienteId: string): Promise<boolean> {
    if (!esCliente(u)) return Promise.resolve(false);
    return this.exigirClienteQueDecide(u, clienteId).then(
      () => true,
      () => false,
    );
  }
}
