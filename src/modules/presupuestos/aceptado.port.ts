import { Injectable } from '@nestjs/common';
import type {
  PresupuestoAceptadoPort,
  PresupuestoResuelto,
} from '../../common/puertos.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { hashDeToken } from './envio/enlace.js';

/**
 * PresupuestoAceptadoPort real (plan §4.1): el link de un presupuesto aceptado
 * cuya ficha todavía no tiene cuenta sirve para registrarse (001/RF-2,
 * CA-15.4); la cuenta nueva queda en las aceptaciones anónimas.
 */
@Injectable()
export class PresupuestoAceptadoReal implements PresupuestoAceptadoPort {
  constructor(private readonly prisma: PrismaService) {}

  async resolver(token: string): Promise<PresupuestoResuelto | null> {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
    const p = await this.prisma.presupuesto.findUnique({
      where: { tokenHash: hashDeToken(token) },
      select: {
        id: true,
        estado: true,
        clienteId: true,
        cliente: { select: { usuarioId: true } },
      },
    });
    if (!p || p.estado !== 'ACEPTADO' || p.cliente.usuarioId) return null;
    return { presupuestoId: p.id, clienteId: p.clienteId };
  }

  async vincularCuenta(
    presupuestoId: string,
    usuarioId: string,
  ): Promise<void> {
    await this.prisma.aceptacion.updateMany({
      where: { presupuestoId, usuarioId: null },
      data: { usuarioId },
    });
  }
}
