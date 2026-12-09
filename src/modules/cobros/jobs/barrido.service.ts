import { InjectQueue } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { OnOutboxMessage, Outbox } from '@nestjs/outbox';
import type { Queue } from 'bullmq';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import {
  type Ambito,
  Disparadores,
  enAmbito,
} from '../disparadores/disparadores.service.js';
import {
  DIAS_DE_ANTICIPO,
  hoyEnArgentina,
  masDias,
} from '../disparadores/fechas.js';
import { siguiente } from '../cuotas/estados.js';
import { COLA_COBROS, EVENTOS_COBROS, type EventoCuota } from '../eventos.js';
import { TrabajosCobros } from '../recibos/recibos.service.js';

type Tx = Prisma.TransactionClient;
export type Cuando = 'PREVIO' | 'DIA' | 'MANUAL';

const conCliente = {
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
} as const;

/**
 * Barrido diario de cobros (RF-6, RF-8), a las 8 de Argentina: habilita por
 * fecha e hito, recuerda 3 días antes y el día del vencimiento, y vence las
 * habilitadas sin pago al día siguiente. Cada paso es idempotente.
 */
@Injectable()
export class BarridoCobros implements OnModuleInit {
  private readonly log = new Logger(BarridoCobros.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly disparadores: Disparadores,
    private readonly trabajos: TrabajosCobros,
    @InjectQueue(COLA_COBROS) private readonly cola: Queue,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  async onModuleInit(): Promise<void> {
    this.trabajos.otros.set('barrido', async () => {
      await this.barrer(this.reloj.ahora());
    });
    await this.cola.upsertJobScheduler(
      'barrido-cobros',
      { pattern: '0 8 * * *', tz: 'America/Argentina/Buenos_Aires' },
      { name: 'barrido', opts: { removeOnComplete: true, removeOnFail: 100 } },
    );
  }

  async barrer(ahora: Date, ambito?: Ambito) {
    const { habilitadas } = await this.disparadores.barrer(ahora, ambito);
    const recordadas = await this.recordar(ahora, ambito);
    const vencidas = await this.vencer(ahora, ambito);
    return { habilitadas, recordadas, vencidas };
  }

  /** CA-8.1: una vez 3 días antes y una el día; no el mismo día que se habilitó. */
  private async recordar(ahora: Date, ambito?: Ambito) {
    const hoy = hoyEnArgentina(ahora);
    let enviados = 0;
    const previas = await this.prisma.cuota.findMany({
      where: {
        estado: 'HABILITADA',
        recordatorioPrevioEn: null,
        fechaPrevista: { gt: hoy, lte: masDias(hoy, DIAS_DE_ANTICIPO) },
        ...enAmbito(ambito),
      },
      select: { id: true, habilitadaEn: true },
    });
    for (const c of previas) {
      const marcada = await this.prisma.cuota.updateMany({
        where: { id: c.id, recordatorioPrevioEn: null },
        data: { recordatorioPrevioEn: ahora },
      });
      const recienHabilitada =
        c.habilitadaEn &&
        hoyEnArgentina(c.habilitadaEn).getTime() === hoy.getTime();
      if (marcada.count && !recienHabilitada) {
        await this.enviarRecordatorio(c.id, 'PREVIO');
        enviados++;
      }
    }
    const delDia = await this.prisma.cuota.findMany({
      where: {
        estado: 'HABILITADA',
        recordatorioDiaEn: null,
        fechaPrevista: hoy,
        ...enAmbito(ambito),
      },
      select: { id: true },
    });
    for (const c of delDia) {
      const marcada = await this.prisma.cuota.updateMany({
        where: { id: c.id, recordatorioDiaEn: null },
        data: { recordatorioDiaEn: ahora },
      });
      if (marcada.count) {
        await this.enviarRecordatorio(c.id, 'DIA');
        enviados++;
      }
    }
    return enviados;
  }

  /** CA-8.2: Habilitada → Vencida al día siguiente del vencimiento (no en validación). */
  private async vencer(ahora: Date, ambito?: Ambito) {
    const hoy = hoyEnArgentina(ahora);
    const vencidas = await this.prisma.cuota.findMany({
      where: {
        estado: 'HABILITADA',
        fechaPrevista: { lt: hoy },
        ...enAmbito(ambito),
      },
      select: { id: true },
    });
    let n = 0;
    for (const { id } of vencidas) {
      const hecha = await this.prisma.$transaction(async (tx) => {
        const [fila] = await tx.$queryRaw<{ estado: string }[]>`
          SELECT estado::text FROM cuotas WHERE id = ${id}::uuid FOR UPDATE`;
        if (fila?.estado !== 'HABILITADA') return false;
        await tx.cuota.update({
          where: { id },
          data: {
            estado: siguiente('HABILITADA', 'vencer'),
            version: { increment: 1 },
          },
        });
        await this.outbox.add(tx, {
          topic: EVENTOS_COBROS.cuotaVencida,
          key: id,
          payload: { cuotaId: id } satisfies EventoCuota,
        });
        return true;
      });
      if (hecha) n++;
    }
    if (n) {
      this.outbox.notify();
      this.log.log(`Cuotas vencidas: ${n}`);
    }
    return n;
  }

  /** CA-8.1 y CA-8.3: al cliente (o al email de la ficha si no tiene cuenta). */
  async enviarRecordatorio(cuotaId: string, cuando: Cuando): Promise<void> {
    const c = await this.prisma.cuota.findUnique({
      where: { id: cuotaId },
      include: conCliente,
    });
    if (!c) return;
    const { cliente, objeto } = c.presupuesto;
    const para = cliente.usuario?.email ?? cliente.email;
    if (!para) return;
    await this.notificador.enviar({
      tipo: 'CUOTA_RECORDATORIO',
      para,
      datos: {
        cuotaId,
        cuando,
        nombre: cliente.nombre,
        objeto,
        numero: c.numero,
        concepto: c.concepto,
        monto: c.monto.toFixed(2),
        moneda: c.moneda,
        estado: c.estado,
        venceEn: c.fechaPrevista?.toISOString().slice(0, 10),
      },
    });
  }

  /** CA-8.2: aviso a Administración. */
  @OnOutboxMessage(EVENTOS_COBROS.cuotaVencida, { consumer: 'cobros-avisos' })
  async avisarVencida({ cuotaId }: EventoCuota): Promise<void> {
    const c = await this.prisma.cuota.findUnique({
      where: { id: cuotaId },
      include: conCliente,
    });
    if (!c) return;
    const admins = await this.prisma.usuario.findMany({
      where: { perfil: 'ADMINISTRACION', estado: 'ACTIVA' },
      select: { email: true },
    });
    for (const a of admins)
      await this.notificador.enviar({
        tipo: 'CUOTA_VENCIDA',
        para: a.email,
        datos: {
          cuotaId,
          cliente: c.presupuesto.cliente.nombre,
          objeto: c.presupuesto.objeto,
          numero: c.numero,
          monto: c.monto.toFixed(2),
          moneda: c.moneda,
          venceEn: c.fechaPrevista?.toISOString().slice(0, 10),
        },
      });
  }
}
