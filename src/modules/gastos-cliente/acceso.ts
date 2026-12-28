// Spec 012 (plan §4, §6.9): quién lee y escribe la cuenta del cliente. La
// Arquitecta y Administración ven todas las cuentas; el cliente y sus
// contactos, las de sus obras (una ajena es 404, Constitución II). Solo la
// Arquitecta configura, solicita y carga (H6); decide el titular o un contacto
// Completo (CA-4.2). La matriz ya corta a Diseñador, Contratista y Sis con 403.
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
import type { RolGastosCliente } from './dominio/estados.js';

export { esCliente, esUuid };

export type Tx = Prisma.TransactionClient;

/** Rol en la cuenta: ARQ, ADM o CLI (cliente o contacto); el resto, null. */
export function rol(
  u: UsuarioActual,
): Exclude<RolGastosCliente, 'SISTEMA'> | null {
  if (u.perfil === 'ARQUITECTA') return 'ARQ';
  if (u.perfil === 'ADMINISTRACION') return 'ADM';
  return esCliente(u) ? 'CLI' : null;
}

/** H6: configurar, solicitar y cargar. */
export function exigirArquitecta(u: UsuarioActual) {
  if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
}

/** Validar, rechazar, pago manual y devolución. */
export function exigirAdministracion(u: UsuarioActual) {
  if (u.perfil !== 'ADMINISTRACION') throw new ErrorNegocio('SIN_PERMISO');
}

/** Lista del estudio (plan §6.1): Arquitecta o Administración. */
export function exigirEstudio(u: UsuarioActual) {
  if (u.perfil !== 'ARQUITECTA' && u.perfil !== 'ADMINISTRACION')
    throw new ErrorNegocio('SIN_PERMISO');
}

/** Gastos y pagos van con fecha de hoy o anterior (día de Argentina). */
export function exigirFechaPasada(fecha: string, reloj: RelojPort) {
  if (fecha > hoyDe(reloj))
    throw new ErrorNegocio('VALIDACION', 'fecha: no puede ser futura');
}

@Injectable()
export class AccesoGastosCliente {
  constructor(
    private readonly prisma: PrismaService,
    private readonly obras: AccesoObras,
    private readonly cobros: AccesoCobros,
  ) {}

  /** La obra con el alcance de la 005: ajena (o inexistente) es 404. */
  obraConCuentas(u: UsuarioActual, obraId: string): Promise<Obra> {
    if (!esUuid(obraId)) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.obras.obra(u, obraId);
  }

  /**
   * CA-4.2: aceptar, rechazar, aprobar y pagar. Perfil CLIENTE o CONTACTO y,
   * si es contacto, vigente con permiso Completo; si no, 403.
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

  /** Cuenta existente con su obra (para las rutas por cuenta); si no, 404. */
  async cuenta(cuentaId: string) {
    const c = esUuid(cuentaId)
      ? await this.prisma.cuentaCliente.findUnique({
          where: { id: cuentaId },
          include: {
            obra: { select: { id: true, clienteId: true, estado: true } },
          },
        })
      : null;
    if (!c) throw new ErrorNegocio('NO_ENCONTRADO');
    return c;
  }
}
