import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { NOTIFICADOR, type NotificadorPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { EVENTOS_CAJA_CHICA, type EventoGastoRechazado } from '../eventos.js';
import { pesos } from '../vistas.js';

/**
 * Avisos de caja chica (plan 011 §6.6, H8): consumidor `caja-chica-avisos`,
 * solo email y solo al responsable. Si el destinatario es quien hizo la
 * acción, no se manda. Un registro que ya no existe no se avisa (no traba el
 * outbox).
 */
@Injectable()
export class AvisosCajaChica {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  /** GASTO_CAJA_CHICA_RECHAZADO a quien cargó el gasto, con el motivo. */
  @OnOutboxMessage(EVENTOS_CAJA_CHICA.gastoRechazado, {
    consumer: 'caja-chica-avisos',
  })
  async alRechazarGasto(e: EventoGastoRechazado): Promise<void> {
    const g = await this.prisma.gastoCajaChica.findUnique({
      where: { id: e.gastoId },
      select: {
        concepto: true,
        monto: true,
        motivo: true,
        revisadoPor: true,
        cargador: { select: { id: true, email: true, nombre: true } },
        fondo: { select: { obra: { select: { id: true, nombre: true } } } },
      },
    });
    if (!g || g.cargador.id === g.revisadoPor || !g.cargador.email) return;
    await this.notificador.enviar({
      tipo: 'GASTO_CAJA_CHICA_RECHAZADO',
      para: g.cargador.email,
      datos: {
        destinatario: g.cargador.nombre,
        gastoId: e.gastoId,
        obra: g.fondo.obra.nombre,
        obraId: g.fondo.obra.id,
        concepto: g.concepto,
        monto: pesos(g.monto),
        motivo: g.motivo,
      },
    });
  }
}
