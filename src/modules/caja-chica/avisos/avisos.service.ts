import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { NOTIFICADOR, type NotificadorPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { aDia } from '../../cronograma/dias.js';
import {
  EVENTOS_CAJA_CHICA,
  type EventoGastoRechazado,
  type EventoReintegroRegistrado,
} from '../eventos.js';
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

  /**
   * REINTEGRO_CAJA_CHICA_REGISTRADO al responsable actual del fondo: es un
   * pago, aviso obligatorio (permisos.md §4).
   */
  @OnOutboxMessage(EVENTOS_CAJA_CHICA.reintegroRegistrado, {
    consumer: 'caja-chica-avisos',
  })
  async alRegistrarReintegro(e: EventoReintegroRegistrado): Promise<void> {
    const r = await this.prisma.reintegroCajaChica.findUnique({
      where: { id: e.reintegroId },
      select: {
        monto: true,
        medio: true,
        fecha: true,
        registradoPor: true,
        _count: { select: { gastos: true } },
        fondo: {
          select: {
            obra: { select: { id: true, nombre: true } },
            responsable: { select: { id: true, email: true, nombre: true } },
          },
        },
      },
    });
    if (!r) return;
    const para = r.fondo.responsable;
    if (para.id === r.registradoPor || !para.email) return;
    await this.notificador.enviar({
      tipo: 'REINTEGRO_CAJA_CHICA_REGISTRADO',
      para: para.email,
      datos: {
        destinatario: para.nombre,
        reintegroId: e.reintegroId,
        obra: r.fondo.obra.nombre,
        obraId: r.fondo.obra.id,
        monto: pesos(r.monto),
        medio: r.medio,
        fecha: aDia(r.fecha),
        gastos: r._count.gastos,
      },
    });
  }
}
