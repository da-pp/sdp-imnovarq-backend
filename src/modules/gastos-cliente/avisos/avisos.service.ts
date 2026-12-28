import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { NOTIFICADOR, type NotificadorPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { EVENTOS_GASTOS_CLIENTE, type EventoReposicion } from '../eventos.js';

const TITULAR = {
  select: {
    nombre: true,
    email: true,
    usuario: { select: { id: true, email: true, nombre: true } },
  },
} as const;

type Titular = {
  nombre: string;
  email: string | null;
  usuario: { id: string; email: string | null; nombre: string } | null;
};

/** Destinatario del titular de la ficha (H10): su usuario o, si no, el email de la ficha. */
const destinoTitular = (t: Titular) => {
  const email = t.usuario?.email ?? t.email;
  return email
    ? {
        id: t.usuario?.id ?? null,
        email,
        nombre: t.usuario?.nombre ?? t.nombre,
      }
    : null;
};

/**
 * Avisos de la cuenta del cliente (plan 012 §6.8, H10): consumidor
 * `gastos-cliente-avisos`, solo email hasta la 018. Los del cliente van al
 * titular. Si el destinatario es quien hizo la acción, no se manda. Un
 * registro que ya no existe no se avisa (no traba el outbox).
 */
@Injectable()
export class AvisosGastosCliente {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  /** CA-5.2: REPOSICION_FONDO_CLIENTE al titular, con el saldo y el mínimo del cruce. */
  @OnOutboxMessage(EVENTOS_GASTOS_CLIENTE.reposicion, {
    consumer: 'gastos-cliente-avisos',
  })
  async alCruzarMinimo(e: EventoReposicion): Promise<void> {
    const c = await this.prisma.cuentaCliente.findUnique({
      where: { id: e.cuentaId },
      select: {
        moneda: true,
        obra: {
          select: { id: true, nombre: true, cliente: TITULAR },
        },
      },
    });
    const para = c && destinoTitular(c.obra.cliente);
    if (!c || !para) return;
    await this.notificador.enviar({
      tipo: 'REPOSICION_FONDO_CLIENTE',
      para: para.email,
      datos: {
        destinatario: para.nombre,
        cuentaId: e.cuentaId,
        obra: c.obra.nombre,
        obraId: c.obra.id,
        saldo: e.saldo,
        minimo: e.minimo,
        moneda: c.moneda,
      },
    });
  }
}
