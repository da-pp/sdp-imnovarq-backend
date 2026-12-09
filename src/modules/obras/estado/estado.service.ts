import { Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoObras, esCliente } from '../acceso.js';
import { AvisosObra } from '../avisos.js';
import { CambiosDeEstado } from '../cambios.js';
import { EVENTOS_OBRAS, type EventoObra } from '../eventos.js';
import { vistaObra } from '../vistas.js';
import type { Reanudacion, Suspension } from './esquemas.js';

type Tx = Prisma.TransactionClient;

/**
 * RF-6: suspender y reanudar (solo la Arquitecta, regla 1). La 007 pausa y
 * reanuda las tareas y la 006 recalcula el cronograma con los eventos.
 */
@Injectable()
export class EstadoObras {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly acceso: AccesoObras,
    private readonly cambios: CambiosDeEstado,
    private readonly avisos: AvisosObra,
  ) {}

  private async paraCambiar(u: UsuarioActual, obraId: string, version: number) {
    const obra = await this.acceso.obra(u, obraId);
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    if (obra.version !== version) throw new ErrorNegocio('OBRA_MODIFICADA');
    return obra;
  }

  async suspender(u: UsuarioActual, obraId: string, d: Suspension) {
    const obra = await this.paraCambiar(u, obraId, d.version);
    await this.prisma.$transaction(async (tx) => {
      await this.cambios.transicionar(tx, obra, 'suspender', {
        usuarioId: u.id,
        motivo: d.motivo,
        visibleCliente: d.visibleCliente,
      });
      await this.outbox.add(tx, {
        topic: EVENTOS_OBRAS.suspendida,
        key: `obra-${obra.id}`,
        payload: {
          obraId: obra.id,
          presupuestoId: obra.presupuestoId,
          clienteId: obra.clienteId,
          motivo: d.motivo,
        } satisfies EventoObra,
      });
    });
    this.outbox.notify();
    // CA-6.1: el motivo oculto no le llega al cliente.
    await this.avisos.avisar('OBRA_SUSPENDIDA', obra, (p) =>
      p.rol !== 'CLIENTE' || d.visibleCliente ? { motivo: d.motivo } : {},
    );
    return this.vista(obraId);
  }

  async reanudar(u: UsuarioActual, obraId: string, d: Reanudacion) {
    const obra = await this.paraCambiar(u, obraId, d.version);
    await this.prisma.$transaction(async (tx) => {
      await this.cambios.transicionar(tx, obra, 'reanudar', {
        usuarioId: u.id,
        motivo: d.motivo,
        visibleCliente: false,
      });
      await this.outbox.add(tx, {
        topic: EVENTOS_OBRAS.reanudada,
        key: `obra-${obra.id}`,
        payload: {
          obraId: obra.id,
          presupuestoId: obra.presupuestoId,
          clienteId: obra.clienteId,
          motivo: d.motivo,
        } satisfies EventoObra,
      });
    });
    this.outbox.notify();
    await this.avisos.avisar('OBRA_REANUDADA', obra);
    return this.vista(obraId);
  }

  /**
   * CA-6.1 y Constitución IV: los cambios de estado, del más nuevo al más
   * viejo. El cliente y sus contactos ven el motivo solo si es visible, y no
   * ven quién lo hizo.
   */
  async historial(u: UsuarioActual, obraId: string) {
    await this.acceso.obra(u, obraId);
    const cambios = await this.prisma.cambioEstadoObra.findMany({
      where: { obraId },
      orderBy: [{ fecha: 'desc' }, { id: 'desc' }],
    });
    const cliente = esCliente(u);
    return cambios.map((c) => ({
      id: c.id,
      de: c.de,
      a: c.a,
      fecha: c.fecha.toISOString(),
      motivo: cliente && !c.visibleCliente ? null : c.motivo,
      ...(cliente
        ? {}
        : { visibleCliente: c.visibleCliente, usuarioId: c.usuarioId }),
    }));
  }

  private async vista(obraId: string) {
    return vistaObra(
      await this.prisma.obra.findUniqueOrThrow({ where: { id: obraId } }),
    );
  }
}
