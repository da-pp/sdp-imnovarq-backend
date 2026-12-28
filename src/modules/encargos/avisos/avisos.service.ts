import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { NOTIFICADOR, type NotificadorPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { aDiaONull } from '../../cronograma/dias.js';
import { EVENTOS_ENCARGOS, type EventoEncargo } from '../eventos.js';

/**
 * Avisos de encargos (plan 014 §6.9, H12): consumidor `encargos-avisos`, solo
 * email hasta la 018. Nunca llevan el proveedor. Un encargo que ya no existe o
 * un titular sin email no se avisa (no traba el outbox). T011 suma la
 * reprogramación y la recepción.
 */
@Injectable()
export class AvisosEncargos {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  /** CA-2.2: ENCARGO_EN_FABRICACION al titular, con la fecha estimada o "a confirmar". */
  @OnOutboxMessage(EVENTOS_ENCARGOS.activado, { consumer: 'encargos-avisos' })
  async alActivar({ encargoId }: EventoEncargo): Promise<void> {
    const e = await this.prisma.encargo.findUnique({
      where: { id: encargoId },
      select: {
        titulo: true,
        fechaEstimada: true,
        obra: {
          select: {
            id: true,
            nombre: true,
            cliente: {
              select: {
                nombre: true,
                email: true,
                usuario: { select: { email: true, nombre: true } },
              },
            },
          },
        },
      },
    });
    const titular = e?.obra.cliente;
    const email = titular?.usuario?.email ?? titular?.email;
    if (!e || !titular || !email) return;
    await this.notificador.enviar({
      tipo: 'ENCARGO_EN_FABRICACION',
      para: email,
      datos: {
        destinatario: titular.usuario?.nombre ?? titular.nombre,
        destino: 'CLIENTE',
        encargoId,
        obraId: e.obra.id,
        obra: e.obra.nombre,
        titulo: e.titulo,
        fechaEstimada: aDiaONull(e.fechaEstimada),
      },
    });
  }
}
