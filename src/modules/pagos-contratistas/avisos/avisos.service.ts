import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { NOTIFICADOR, type NotificadorPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { aDia } from '../../cronograma/dias.js';
import {
  EVENTOS_PAGOS_CONTRATISTAS,
  type EventoPagoRegistrado,
} from '../eventos.js';
import { pesos } from '../vistas.js';

/**
 * Aviso del pago al contratista (CA-8.3, regla 7: solo email hasta la 018),
 * aunque esté dado de baja (CA-8.5). Los `datos` no llevan CBU ni alias
 * (regla 5); el enlace va a /mis-cobros (lo arma la plantilla).
 */
@Injectable()
export class AvisosPagosContratistas {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  @OnOutboxMessage(EVENTOS_PAGOS_CONTRATISTAS.pagoRegistrado, {
    consumer: 'legajos-avisos',
  })
  async alRegistrarPago(e: EventoPagoRegistrado): Promise<void> {
    const p = await this.prisma.pagoContratista.findUnique({
      where: { id: e.pagoId },
      select: {
        monto: true,
        medio: true,
        fecha: true,
        contratista: { select: { email: true, nombre: true } },
        tareas: {
          select: { tarea: { select: { titulo: true } } },
          orderBy: { tareaId: 'asc' },
        },
      },
    });
    if (!p) return;
    await this.notificador.enviar({
      tipo: 'PAGO_CONTRATISTA_REGISTRADO',
      para: p.contratista.email,
      datos: {
        destinatario: p.contratista.nombre,
        pagoId: e.pagoId,
        monto: pesos(p.monto),
        medio: p.medio,
        fecha: aDia(p.fecha),
        tareas: p.tareas.map((t) => t.tarea.titulo),
      },
    });
  }
}
