import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { sumarDias } from '../../cronograma/motor/calendario.js';
import { aDia, aFecha } from '../../cronograma/dias.js';
import { hoyDe } from '../../legajos/vistas.js';
import {
  debeAvisarVencida,
  debeRecordarSeleccion,
  debeRecordarVisita,
} from '../dominio/recordatorio.js';
import { COLA_TERMINACIONES } from '../eventos.js';
import { ParametrosTerminaciones } from '../parametros.js';
import {
  datosVisita,
  destinoTitular,
  OBRA_CON_TITULAR,
  VISITA,
} from './avisos.service.js';

const DIA_MS = 24 * 3_600_000;
const TRABAJO = 'barrido-terminaciones';
/** Plan §6.8: el barrido no avisa con la obra Suspendida, Finalizada o después. */
const OBRA_ACTIVA = {
  estado: { in: ['PENDIENTE_DE_INICIO', 'EN_CURSO'] },
} satisfies Prisma.ObraWhereInput;

/**
 * CA-2.2, CA-5.1b, H12: barrido horario sin outbox, con marcas condicionales
 * (`updateMany … WHERE marca IS NULL`) para no mandar dos veces con dos
 * instancias:
 * - SELECCION_RECORDATORIO al titular N días antes de la fecha límite;
 * - SELECCION_VENCIDA a la Arquitecta que la creó, al pasar la fecha;
 * - VISITA_COMPRAS_RECORDATORIO al titular 24 h antes de la visita.
 * Copia de `diseno/avisos/barrido.ts`.
 */
@Injectable()
export class BarridoTerminaciones implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly parametros: ParametrosTerminaciones,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    @InjectQueue(COLA_TERMINACIONES) private readonly cola: Queue,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.cola.upsertJobScheduler(
      TRABAJO,
      { pattern: '20 * * * *', tz: 'America/Argentina/Buenos_Aires' },
      { name: TRABAJO, opts: { removeOnComplete: true, removeOnFail: 100 } },
    );
  }

  /** Corre los tres avisos; devuelve cuántos emails salieron. */
  async recordatorios(): Promise<number> {
    return (await this.selecciones()) + (await this.visitas());
  }

  private async selecciones(): Promise<number> {
    const ahora = this.reloj.ahora();
    const hoy = hoyDe(this.reloj);
    const dias = this.parametros.diasRecordatorio;
    const candidatas = await this.prisma.seleccion.findMany({
      where: {
        estado: 'ABIERTA',
        obra: OBRA_ACTIVA,
        OR: [
          {
            recordatorioEnviadoEn: null,
            fechaLimite: { lte: aFecha(sumarDias(hoy, dias)) },
          },
          { vencimientoAvisadoEn: null, fechaLimite: { lt: aFecha(hoy) } },
        ],
      },
      select: {
        id: true,
        estado: true,
        titulo: true,
        fechaLimite: true,
        recordatorioEnviadoEn: true,
        vencimientoAvisadoEn: true,
        creador: { select: { email: true, nombre: true } },
        obra: OBRA_CON_TITULAR,
      },
    });
    let enviados = 0;
    for (const s of candidatas) {
      const fechaLimite = aDia(s.fechaLimite);
      const datos = {
        seleccionId: s.id,
        titulo: s.titulo,
        fechaLimite,
        obra: s.obra.nombre,
        obraId: s.obra.id,
      };
      const p = { ...s, fechaLimite };
      if (debeRecordarSeleccion(p, hoy, dias)) {
        const { count } = await this.prisma.seleccion.updateMany({
          where: { id: s.id, estado: 'ABIERTA', recordatorioEnviadoEn: null },
          data: { recordatorioEnviadoEn: ahora },
        });
        const para = destinoTitular(s.obra.cliente);
        if (count && para) {
          enviados++;
          await this.notificador.enviar({
            tipo: 'SELECCION_RECORDATORIO',
            para: para.email,
            datos: { ...datos, destinatario: para.nombre },
          });
        }
      }
      if (debeAvisarVencida(p, hoy)) {
        const { count } = await this.prisma.seleccion.updateMany({
          where: { id: s.id, estado: 'ABIERTA', vencimientoAvisadoEn: null },
          data: { vencimientoAvisadoEn: ahora },
        });
        if (count) {
          enviados++;
          await this.notificador.enviar({
            tipo: 'SELECCION_VENCIDA',
            para: s.creador.email,
            datos: { ...datos, destinatario: s.creador.nombre },
          });
        }
      }
    }
    return enviados;
  }

  private async visitas(): Promise<number> {
    const ahora = this.reloj.ahora();
    const candidatas = await this.prisma.visitaCompras.findMany({
      where: {
        estado: 'AGENDADA',
        recordatorioEnviadoEn: null,
        inicio: { gt: ahora, lte: new Date(ahora.getTime() + DIA_MS) },
        obra: OBRA_ACTIVA,
      },
      select: {
        ...VISITA,
        estado: true,
        programadaEn: true,
        recordatorioEnviadoEn: true,
      },
    });
    let enviados = 0;
    for (const v of candidatas) {
      if (!debeRecordarVisita(v, ahora)) continue;
      const { count } = await this.prisma.visitaCompras.updateMany({
        where: { id: v.id, estado: 'AGENDADA', recordatorioEnviadoEn: null },
        data: { recordatorioEnviadoEn: ahora },
      });
      const para = destinoTitular(v.obra.cliente);
      if (!count || !para) continue;
      enviados++;
      await this.notificador.enviar({
        tipo: 'VISITA_COMPRAS_RECORDATORIO',
        para: para.email,
        datos: datosVisita(v, para),
      });
    }
    return enviados;
  }
}

@Processor(COLA_TERMINACIONES)
export class TrabajosTerminaciones extends WorkerHost {
  constructor(private readonly barrido: BarridoTerminaciones) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === TRABAJO) await this.barrido.recordatorios();
  }
}
