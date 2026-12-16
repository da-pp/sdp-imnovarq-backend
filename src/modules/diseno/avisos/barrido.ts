import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { debeRecordar } from '../dominio/recordatorio.js';
import { COLA_DISENO } from '../eventos.js';
import { ParametrosDiseno } from '../parametros.js';

const DIA = 24 * 3_600_000;

/**
 * CA-6.5: barrido horario. Una versión publicada sin respuesta del cliente a
 * los N días corridos: un recordatorio al cliente y un aviso a la Arquitecta,
 * una sola vez por versión (marca condicional). Idempotente.
 */
@Injectable()
export class BarridoDiseno implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly parametros: ParametrosDiseno,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    @InjectQueue(COLA_DISENO) private readonly cola: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.cola.upsertJobScheduler(
      'barrido-diseno',
      { pattern: '15 * * * *', tz: 'America/Argentina/Buenos_Aires' },
      {
        name: 'barrido-diseno',
        opts: { removeOnComplete: true, removeOnFail: 100 },
      },
    );
  }

  async recordatorios(): Promise<number> {
    const ahora = this.reloj.ahora();
    const dias = this.parametros.diasRecordatorio;
    const limite = new Date(ahora.getTime() - dias * DIA);
    const candidatas = await this.prisma.versionDiseno.findMany({
      where: {
        estado: 'PUBLICADA',
        recordatorioEnviadoEn: null,
        publicadaEn: { lte: limite },
        obra: { estado: { in: ['PENDIENTE_DE_INICIO', 'EN_CURSO'] } },
      },
      include: {
        ambiente: { select: { nombre: true } },
        obra: {
          select: {
            id: true,
            nombre: true,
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
    });
    const arq = await this.prisma.usuario.findFirst({
      where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
      select: { email: true, nombre: true },
    });
    let enviados = 0;
    for (const v of candidatas) {
      if (!debeRecordar(v, ahora, dias)) continue;
      const { count } = await this.prisma.versionDiseno.updateMany({
        where: { id: v.id, recordatorioEnviadoEn: null, estado: 'PUBLICADA' },
        data: { recordatorioEnviadoEn: ahora },
      });
      if (!count) continue;
      enviados++;
      const datos = {
        obra: v.obra.nombre,
        obraId: v.obra.id,
        ambiente: v.ambiente.nombre,
        numero: v.numero,
      };
      const cliente = v.obra.cliente.usuario?.email ?? v.obra.cliente.email;
      if (cliente)
        await this.notificador.enviar({
          tipo: 'DISENO_RECORDATORIO',
          para: cliente,
          datos: { ...datos, destinatario: v.obra.cliente.nombre },
        });
      if (arq)
        await this.notificador.enviar({
          tipo: 'DISENO_SIN_RESPUESTA',
          para: arq.email,
          datos: { ...datos, destinatario: arq.nombre },
        });
    }
    return enviados;
  }
}

@Processor(COLA_DISENO)
export class TrabajosDiseno extends WorkerHost {
  constructor(private readonly barrido: BarridoDiseno) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'barrido-diseno') await this.barrido.recordatorios();
  }
}
