import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { Job, Queue } from 'bullmq';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { aDia, aFecha } from '../../cronograma/dias.js';
import {
  aMarcar,
  type AvisoVencimiento,
  avisoQueCorresponde,
} from '../dominio/vencimientos.js';
import {
  claveLegajo,
  EVENTOS_LEGAJOS,
  type EventoVencimiento,
} from '../eventos.js';
import { ParametrosLegajos } from '../parametros.js';
import { hoyDe } from '../vistas.js';

type Tx = Prisma.TransactionClient;

export const COLA_LEGAJOS = 'legajos';

/** Columna de marca de cada aviso (idempotencia). */
const COLUMNA = {
  D30: 'aviso30En',
  D15: 'aviso15En',
  DIA: 'avisoDiaEn',
  VENCIDO: 'avisoVencidoEn',
} as const satisfies Record<AvisoVencimiento, string>;

/** Acota el barrido (los e2e lo limitan a sus legajos, como el de cobros). */
export type AmbitoLegajos = { legajoIds?: string[] };

const masDias = (dia: string, n: number) =>
  aDia(new Date(aFecha(dia).getTime() + n * 86_400_000));

/**
 * RF-3 (CA-3.1, CA-3.2, H16): barrido diario a las 8 de Argentina de los
 * documentos actuales (de contratistas activos y ayudantes activos). Marca de
 * forma condicional el aviso que corresponde (y los anteriores si se perdieron
 * días) y agrega `legajos.vencimiento` al outbox en la misma transacción. Un
 * documento renovado deja de ser actual y no avisa más. Idempotente.
 */
@Injectable()
export class BarridoLegajos implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly parametros: ParametrosLegajos,
    @InjectQueue(COLA_LEGAJOS) private readonly cola: Queue,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.cola.upsertJobScheduler(
      'barrido-legajos',
      { pattern: '0 8 * * *', tz: 'America/Argentina/Buenos_Aires' },
      {
        name: 'barrido-legajos',
        opts: { removeOnComplete: true, removeOnFail: 100 },
      },
    );
  }

  /** Devuelve cuántos avisos agregó al outbox. */
  async barrer(
    ahora: Date = this.reloj.ahora(),
    ambito?: AmbitoLegajos,
  ): Promise<number> {
    const hoy = hoyDe({ ahora: () => ahora });
    const dias = this.parametros.diasAviso;
    const limite = masDias(hoy, Math.max(0, ...dias));
    const candidatos = await this.prisma.documentoLegajo.findMany({
      where: {
        actual: true,
        avisoVencidoEn: null,
        vencimiento: { lte: aFecha(limite) },
        legajo: {
          usuario: { perfil: 'CONTRATISTA', estado: { not: 'BAJA' } },
          ...(ambito?.legajoIds && { id: { in: ambito.legajoIds } }),
        },
        OR: [{ ayudanteId: null }, { ayudante: { bajaEn: null } }],
      },
      select: {
        id: true,
        legajoId: true,
        vencimiento: true,
        aviso30En: true,
        aviso15En: true,
        avisoDiaEn: true,
        avisoVencidoEn: true,
      },
    });
    let avisos = 0;
    for (const d of candidatos) {
      const cuando = avisoQueCorresponde(
        aDia(d.vencimiento),
        hoy,
        {
          d30: d.aviso30En !== null,
          d15: d.aviso15En !== null,
          dia: d.avisoDiaEn !== null,
          vencido: d.avisoVencidoEn !== null,
        },
        dias,
      );
      if (!cuando) continue;
      const columnas = aMarcar(cuando)
        .map((a) => COLUMNA[a])
        .filter((c) => d[c] === null);
      const marcado = await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.documentoLegajo.updateMany({
          where: {
            id: d.id,
            actual: true,
            ...Object.fromEntries(columnas.map((c) => [c, null])),
          },
          data: Object.fromEntries(columnas.map((c) => [c, ahora])),
        });
        if (!count) return false;
        await this.outbox.add(tx, {
          topic: EVENTOS_LEGAJOS.vencimiento,
          key: claveLegajo(d.legajoId),
          payload: { documentoId: d.id, cuando } satisfies EventoVencimiento,
        });
        return true;
      });
      if (marcado) avisos++;
    }
    if (avisos) this.outbox.notify();
    return avisos;
  }
}

@Processor(COLA_LEGAJOS)
export class TrabajosLegajos extends WorkerHost {
  constructor(private readonly barrido: BarridoLegajos) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'barrido-legajos') await this.barrido.barrer();
  }
}
