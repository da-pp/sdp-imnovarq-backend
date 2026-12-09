import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { AlcanceClientes } from '../clientes/alcance.js';

const esCliente = (u: UsuarioActual) =>
  u.perfil === 'CLIENTE' || u.perfil === 'CONTACTO';

/**
 * Alcance de cobros sobre la matriz (comprobantes-recibos): el cliente y sus
 * contactos ven solo las cuotas de sus fichas (una ajena es 404); el
 * personal con lectura, todas.
 */
@Injectable()
export class AccesoCobros {
  constructor(
    private readonly prisma: PrismaService,
    private readonly alcance: AlcanceClientes,
  ) {}

  async cuota(u: UsuarioActual, cuotaId: string) {
    const c = await this.prisma.cuota.findUnique({
      where: { id: cuotaId },
      include: { presupuesto: { select: { clienteId: true } } },
    });
    if (!c) throw new ErrorNegocio('NO_ENCONTRADO');
    await this.exigirFicha(u, c.presupuesto.clienteId);
    return c;
  }

  propias(u: UsuarioActual): Promise<string[]> {
    return this.alcance.propias(u);
  }

  async exigirFicha(u: UsuarioActual, clienteId: string): Promise<void> {
    if (esCliente(u) && !(await this.alcance.propias(u)).includes(clienteId))
      throw new ErrorNegocio('NO_ENCONTRADO');
  }

  /**
   * CA-1.4: además del titular, solo un contacto vigente con permiso
   * Completo actúa en nombre del cliente.
   */
  async exigirTitularOCompleto(
    u: UsuarioActual,
    clienteId: string,
  ): Promise<void> {
    if (u.perfil === 'CLIENTE') return;
    const contacto = await this.prisma.contactoAdicional.findFirst({
      where: {
        usuarioId: u.id,
        clienteId,
        estado: 'ACTIVO',
        permiso: 'COMPLETO',
      },
      select: { id: true },
    });
    if (!contacto) throw new ErrorNegocio('PERMISO_INSUFICIENTE');
  }
}
