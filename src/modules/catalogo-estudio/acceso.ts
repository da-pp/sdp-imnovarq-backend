// Spec 013 (plan §4, §6.9): quién usa el catálogo del estudio y sus ventas.
// Solo la Arquitecta ve y edita productos (H15, CA-4.1); la Arquitecta y
// Administración ven las ventas con costo y margen (CA-4.3); el cliente y sus
// contactos ven las ventas de sus obras (una ajena es 404, Constitución II) y
// pagan si son el titular o un contacto Completo. El Diseñador no ve ventas
// (H14). La matriz ya corta a Contratista y Sis con 403.
import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { RelojPort } from '../../common/puertos.js';
import type { Obra, Prisma } from '../../generated/prisma/client.js';
import type { EstadoObra } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { AccesoCobros } from '../cobros/acceso.js';
import { esUuid } from '../legajos/acceso.js';
import { hoyDe } from '../legajos/vistas.js';
import { admiteMovimiento } from '../gastos-cliente/dominio/obra.js';
import { AccesoObras, esCliente } from '../obras/acceso.js';
import type { RolCatalogoEstudio } from './dominio/estados.js';

export { esCliente, esUuid };

export type Tx = Prisma.TransactionClient;

/** Rol en el catálogo: ARQ, ADM o CLI (cliente o contacto); el resto, null. */
export function rol(
  u: UsuarioActual,
): Exclude<RolCatalogoEstudio, 'SISTEMA'> | null {
  if (u.perfil === 'ARQUITECTA') return 'ARQ';
  if (u.perfil === 'ADMINISTRACION') return 'ADM';
  return esCliente(u) ? 'CLI' : null;
}

/** Productos (H15, CA-4.1): solo la Arquitecta. */
export function exigirArquitecta(u: UsuarioActual) {
  if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
}

/** Panel, validar, rechazar y pago manual. */
export function exigirAdministracion(u: UsuarioActual) {
  if (u.perfil !== 'ADMINISTRACION') throw new ErrorNegocio('SIN_PERMISO');
}

/** Lista de ventas para el contador (CA-4.3): Arquitecta o Administración. */
export function exigirEstudio(u: UsuarioActual) {
  if (u.perfil !== 'ARQUITECTA' && u.perfil !== 'ADMINISTRACION')
    throw new ErrorNegocio('SIN_PERMISO');
}

/** Pagos con fecha de hoy o anterior (día de Argentina). */
export function exigirFechaPasada(fecha: string, reloj: RelojPort) {
  if (fecha > hoyDe(reloj))
    throw new ErrorNegocio('VALIDACION', 'fecha: no puede ser futura');
}

/**
 * H11 (como la 012): pagar, pago manual y subir comprobantes solo con la obra
 * Pendiente de inicio, En curso o Suspendida. Validar y rechazar no la miran.
 */
export function exigirObraConMovimiento(o: { estado: EstadoObra }) {
  if (!admiteMovimiento(o.estado))
    throw new ErrorNegocio(
      'TRANSICION_INVALIDA',
      'La obra no admite pagos del catálogo en este estado',
    );
}

@Injectable()
export class AccesoCatalogoEstudio {
  constructor(
    private readonly prisma: PrismaService,
    private readonly obras: AccesoObras,
    private readonly cobros: AccesoCobros,
  ) {}

  /** La obra con el alcance de la 005: ajena (o inexistente) es 404. */
  obra(u: UsuarioActual, obraId: string): Promise<Obra> {
    if (!esUuid(obraId)) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.obras.obra(u, obraId);
  }

  /**
   * La venta con su obra, con el alcance de la obra (ajena: 404). El
   * Diseñador y cualquier perfil sin rol en el catálogo: 403 (H14).
   */
  async ventaConObra(u: UsuarioActual, ventaId: string) {
    if (rol(u) === null) throw new ErrorNegocio('SIN_PERMISO');
    const v = esUuid(ventaId)
      ? await this.prisma.venta.findUnique({
          where: { id: ventaId },
          select: { id: true, obraId: true, clienteId: true },
        })
      : null;
    if (!v) throw new ErrorNegocio('NO_ENCONTRADO');
    const obra = await this.obra(u, v.obraId);
    return { venta: v, obra };
  }

  /**
   * Pagar (CA-4.2): perfil CLIENTE o CONTACTO y, si es contacto, vigente con
   * permiso Completo; si no, 403.
   */
  async exigirClienteQueDecide(u: UsuarioActual, clienteId: string) {
    if (!esCliente(u)) throw new ErrorNegocio('SIN_PERMISO');
    await this.cobros.exigirTitularOCompleto(u, clienteId);
  }

  /** Lo mismo, como booleano (para `puedo`). */
  puedeDecidir(u: UsuarioActual, clienteId: string): Promise<boolean> {
    return this.exigirClienteQueDecide(u, clienteId).then(
      () => true,
      () => false,
    );
  }
}
