import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { NOTIFICADOR, type NotificadorPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { EVENTOS_COBROS } from '../eventos.js';
import type { EventoPago } from './registro.js';

/** CA-2.2 y CA-4.2: el pago registrado se avisa al cliente y a la Arquitecta. */
@Injectable()
export class AvisosPago {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  @OnOutboxMessage(EVENTOS_COBROS.cuotaPagada, { consumer: 'cobros-avisos' })
  async avisar({ cuotaId, pagoId }: EventoPago): Promise<void> {
    const pago = await this.prisma.pago.findUnique({
      where: { id: pagoId },
      include: {
        recibos: { orderBy: { createdAt: 'asc' }, take: 1 },
        cuota: {
          include: {
            presupuesto: {
              select: {
                objeto: true,
                cliente: {
                  select: {
                    nombre: true,
                    email: true,
                    usuario: { select: { email: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!pago) return;
    const { cliente, objeto } = pago.cuota.presupuesto;
    const arquitectas = await this.prisma.usuario.findMany({
      where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
      select: { email: true },
    });
    const para = [
      cliente.usuario?.email ?? cliente.email,
      ...arquitectas.map((a) => a.email),
    ].filter((x): x is string => !!x);
    for (const email of new Set(para))
      await this.notificador.enviar({
        tipo: 'PAGO_VALIDADO',
        para: email,
        datos: {
          cuotaId,
          pagoId,
          cliente: cliente.nombre,
          objeto,
          numero: pago.cuota.numero,
          concepto: pago.cuota.concepto,
          monto: pago.monto.toFixed(2),
          moneda: pago.moneda,
          recibo: pago.recibos[0]?.numero,
        },
      });
  }
}
