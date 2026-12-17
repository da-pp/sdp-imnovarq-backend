import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import type { Job, Queue } from 'bullmq';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { hoyEnArgentina } from '../../cobros/disparadores/fechas.js';
import { aDia, aFecha } from '../dias.js';
import {
  COLA_CRONOGRAMA,
  EVENTOS_CRONOGRAMA,
  type FinCambiado,
  type TareasMovidas,
} from '../eventos.js';
import {
  type Calendario,
  type Dia,
  esDiaDeObra,
  sumarDias,
} from '../motor/calendario.js';
import { sumarDiasHabiles } from '../motor/dias-habiles.js';
import type { Conflicto } from '../motor/programar.js';
import { ParametrosCronograma } from '../parametros.js';
import {
  EJECUCION_TAREAS,
  type EstadoEjecucion,
  type EjecucionTareasPort,
} from '../puertos/puertos.js';

const TURNO_TEXTO = {
  TURNO_MANANA: 'turno mañana',
  TURNO_TARDE: 'turno tarde',
  DIA_COMPLETO: 'día completo',
} as const;

const nombreDe = (u: { nombre: string; apellido?: string | null }) =>
  `${u.nombre} ${u.apellido ?? ''}`.trim();

/** 007: no empezadas (CA-6.4 de la 006: atrasada si su inicio ya pasó). */
const SIN_INICIAR: readonly EstadoEjecucion[] = [
  'PLANIFICADA',
  'ASIGNADA',
  'ACEPTADA',
  'RECHAZADA',
];
/** 007: en ejecución, sin entregar (por vencer). En revisión ya entregó. */
const EN_EJECUCION: readonly EstadoEjecucion[] = [
  'EN_CURSO',
  'BLOQUEADA',
  'CON_CORRECCIONES',
];
/** Para acotar el barrido en los e2e (comparten la base). */
export type AmbitoAlertas = { obraIds?: string[] };

/**
 * RF-11: alertas del cronograma. El barrido diario avisa al contratista el
 * día de obra anterior al inicio de su tarea (CA-11.2, plan S8) y a la
 * Arquitecta las tareas atrasadas o por vencer (CA-11.1, con la 007). Los
 * consumidores de cronograma-avisos mandan los avisos de CA-11.3.
 */
@Injectable()
export class AlertasCronograma implements OnModuleInit {
  private readonly log = new Logger(AlertasCronograma.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly parametros: ParametrosCronograma,
    @InjectQueue(COLA_CRONOGRAMA) private readonly cola: Queue,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    @Inject(EJECUCION_TAREAS) private readonly ejecucion: EjecucionTareasPort,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.cola.upsertJobScheduler(
      'alertas-cronograma',
      {
        pattern: `0 ${this.parametros.horaAlertas} * * *`,
        tz: 'America/Argentina/Buenos_Aires',
      },
      {
        name: 'alertas-cronograma',
        opts: { removeOnComplete: true, removeOnFail: 100 },
      },
    );
  }

  correr() {
    return this.barrer(this.reloj.ahora());
  }

  private async calendario(desde: Dia): Promise<Calendario> {
    const feriados = await this.prisma.feriado.findMany({
      where: { fecha: { gte: aFecha(desde) } },
      select: { fecha: true },
    });
    return {
      feriados: new Set(feriados.map((f) => aDia(f.fecha))),
      permitidas: null,
      ruido: null,
    };
  }

  async barrer(ahora: Date, ambito: AmbitoAlertas = {}) {
    const hoy = aDia(hoyEnArgentina(ahora));
    const cal = await this.calendario(hoy);
    let siguiente = sumarDias(hoy, 1);
    while (!esDiaDeObra(siguiente, cal)) siguiente = sumarDias(siguiente, 1);
    const enObras = {
      obra: {
        estado: 'EN_CURSO' as const,
        ...(ambito.obraIds && { id: { in: ambito.obraIds } }),
      },
    };
    return {
      contratistas: await this.porIniciar(siguiente, enObras),
      arquitecta: await this.atrasadasYPorVencer(hoy, cal, enObras),
    };
  }

  /**
   * CA-11.2: tareas que empiezan el próximo día de obra (una del lunes se
   * avisa el sábado). Se reserva antes de enviar: dos barridos no avisan dos
   * veces; un cambio de fechas borra la marca.
   */
  private async porIniciar(dia: Dia, enObras: object) {
    const tareas = await this.prisma.tarea.findMany({
      where: {
        inicio: aFecha(dia),
        avisoInicioPara: null,
        // 007 CA-2.0: solo las ya enviadas y sin empezar.
        estado: { in: ['ASIGNADA', 'ACEPTADA'] },
        contratistaPrevistoId: { not: null },
        ...enObras,
      },
      include: {
        obra: { select: { nombre: true } },
        contratistaPrevisto: {
          select: { email: true, nombre: true, apellido: true, estado: true },
        },
      },
    });
    let enviados = 0;
    for (const t of tareas) {
      const c = t.contratistaPrevisto;
      if (!c || c.estado !== 'ACTIVA') continue;
      const { count } = await this.prisma.tarea.updateMany({
        where: { id: t.id, avisoInicioPara: null, inicio: aFecha(dia) },
        data: { avisoInicioPara: aFecha(dia) },
      });
      if (count !== 1) continue;
      await this.notificador.enviar({
        tipo: 'TAREA_POR_INICIAR',
        para: c.email,
        datos: {
          tareaId: t.id,
          tarea: t.titulo,
          obra: t.obra.nombre,
          fecha: dia,
          turno: TURNO_TEXTO[t.modalidad],
          destinatario: nombreDe(c),
        },
      });
      enviados++;
    }
    return enviados;
  }

  /**
   * CA-11.1: sin iniciar después de su inicio, o a N días hábiles del fin sin
   * terminar. Necesita los estados de la 007: con el puerto nulo no avisa.
   */
  private async atrasadasYPorVencer(
    hoy: Dia,
    cal: Calendario,
    enObras: object,
  ) {
    const limite = sumarDiasHabiles(hoy, this.parametros.diasPorVencer, cal);
    const tareas = await this.prisma.tarea.findMany({
      where: {
        ...enObras,
        // Un aviso por tarea mientras no cambien sus fechas (el recálculo borra la marca).
        avisoVencePara: null,
        OR: [
          { inicio: { lt: aFecha(hoy) } },
          { fin: { gte: aFecha(hoy), lte: aFecha(limite) } },
        ],
      },
      include: { obra: { select: { id: true, nombre: true } } },
    });
    if (!tareas.length) return 0;
    const estados = await this.ejecucion.estados(tareas.map((t) => t.id));
    const arquitectas = await this.prisma.usuario.findMany({
      where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
      select: { email: true },
    });
    let enviados = 0;
    for (const t of tareas) {
      const estado = estados.get(t.id);
      if (!estado) continue;
      const inicio = t.inicio ? aDia(t.inicio) : null;
      const fin = t.fin ? aDia(t.fin) : null;
      const avisos: {
        tipo: 'TAREA_ATRASADA' | 'TAREA_POR_VENCER';
        fecha: Dia;
      }[] = [];
      if (inicio && inicio < hoy && SIN_INICIAR.includes(estado)) {
        const { count } = await this.prisma.tarea.updateMany({
          where: { id: t.id, avisoVencePara: null },
          data: { avisoVencePara: aFecha(inicio) },
        });
        if (count === 1) avisos.push({ tipo: 'TAREA_ATRASADA', fecha: inicio });
      } else if (
        fin &&
        fin <= limite &&
        (SIN_INICIAR.includes(estado) || EN_EJECUCION.includes(estado))
      ) {
        const { count } = await this.prisma.tarea.updateMany({
          where: { id: t.id, avisoVencePara: null },
          data: { avisoVencePara: aFecha(fin) },
        });
        if (count === 1) avisos.push({ tipo: 'TAREA_POR_VENCER', fecha: fin });
      }
      for (const a of avisos)
        for (const arq of arquitectas) {
          await this.notificador.enviar({
            tipo: a.tipo,
            para: arq.email,
            datos: {
              obraId: t.obra.id,
              obra: t.obra.nombre,
              tareaId: t.id,
              tarea: t.titulo,
              fecha: a.fecha,
            },
          });
          enviados++;
        }
    }
    return enviados;
  }

  /** CA-11.3: a cada contratista afectado, sus tareas con las fechas nuevas. */
  @OnOutboxMessage(EVENTOS_CRONOGRAMA.tareasMovidas, {
    consumer: 'cronograma-avisos',
  })
  async alMoverTareas({ obraId, tareas }: TareasMovidas): Promise<void> {
    const obra = await this.prisma.obra.findUnique({
      where: { id: obraId },
      select: { nombre: true },
    });
    if (!obra) return;
    const porContratista = new Map<string, TareasMovidas['tareas']>();
    for (const t of tareas)
      porContratista.set(t.contratistaId, [
        ...(porContratista.get(t.contratistaId) ?? []),
        t,
      ]);
    const usuarios = await this.prisma.usuario.findMany({
      where: { id: { in: [...porContratista.keys()] }, estado: 'ACTIVA' },
      select: { id: true, email: true, nombre: true, apellido: true },
    });
    for (const u of usuarios)
      await this.notificador.enviar({
        tipo: 'TAREAS_REPROGRAMADAS',
        para: u.email,
        datos: {
          obra: obra.nombre,
          destinatario: nombreDe(u),
          tareas: (porContratista.get(u.id) ?? []).map((t) => ({
            titulo: t.titulo,
            inicio: t.inicio,
            fin: t.fin,
          })),
        },
      });
  }

  /** CA-11.3 y CA-7.3: al cliente, la fecha nueva con el texto por tipo. */
  @OnOutboxMessage(EVENTOS_CRONOGRAMA.finCambiado, {
    consumer: 'cronograma-avisos',
  })
  async alCambiarFin(e: FinCambiado): Promise<void> {
    const obra = await this.prisma.obra.findUnique({
      where: { id: e.obraId },
      select: {
        nombre: true,
        cliente: {
          select: {
            nombre: true,
            email: true,
            usuario: { select: { email: true } },
          },
        },
      },
    });
    const para = obra?.cliente.usuario?.email ?? obra?.cliente.email;
    if (!obra || !para) return;
    await this.notificador.enviar({
      tipo: 'FIN_ESTIMADO_CAMBIADO',
      para,
      datos: {
        obraId: e.obraId,
        obra: obra.nombre,
        destinatario: obra.cliente.nombre,
        finAnterior: e.finAnterior,
        finNuevo: e.finNuevo,
        motivo: e.motivo,
      },
    });
  }

  /** Un recálculo externo dejó a un contratista en dos obras: aviso a la Arquitecta. */
  async avisarConflictos(
    obraId: string,
    conflictos: Conflicto[],
  ): Promise<void> {
    if (!conflictos.length) return;
    const obra = await this.prisma.obra.findUnique({
      where: { id: obraId },
      select: { nombre: true },
    });
    const tareas = await this.prisma.tarea.findMany({
      where: {
        id: { in: conflictos.flatMap((c) => [c.tareaId, c.tareaAjenaId]) },
      },
      select: { id: true, titulo: true, obra: { select: { nombre: true } } },
    });
    const t = new Map(tareas.map((x) => [x.id, x]));
    const arquitectas = await this.prisma.usuario.findMany({
      where: { perfil: 'ARQUITECTA', estado: 'ACTIVA' },
      select: { email: true },
    });
    for (const a of arquitectas)
      await this.notificador.enviar({
        tipo: 'CONFLICTO_CRONOGRAMA',
        para: a.email,
        datos: {
          obraId,
          obra: obra?.nombre ?? '',
          conflictos: conflictos.map((c) => ({
            fecha: c.fecha,
            turno:
              c.turno === 'T' ? 'tarde' : c.turno === 'S' ? 'sábado' : 'mañana',
            tarea: t.get(c.tareaId)?.titulo ?? '',
            obra: t.get(c.tareaAjenaId)?.obra.nombre ?? '',
          })),
        },
      });
    this.log.warn(
      `La obra ${obraId} quedó con ${conflictos.length} conflictos de contratista`,
    );
  }
}

@Processor(COLA_CRONOGRAMA)
export class TrabajosCronograma extends WorkerHost {
  constructor(private readonly alertas: AlertasCronograma) {
    super();
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'alertas-cronograma') await this.alertas.correr();
  }
}
