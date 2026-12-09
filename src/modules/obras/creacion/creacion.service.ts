import { Inject, Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage, Outbox } from '@nestjs/outbox';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { hoyEnArgentina, masDias } from '../../cobros/disparadores/fechas.js';
import { EVENTOS_COBROS } from '../../cobros/eventos.js';
import type { SenaValidada } from '../../cobros/sena/sena.js';
import { CambiosDeEstado } from '../cambios.js';
import { EVENTOS_OBRAS, type EventoObra } from '../eventos.js';
import { ParametrosObras } from '../parametros.js';
import {
  DOCUMENTOS,
  type DocumentosPort,
  GENERADOR_TAREAS,
  type GeneradorTareasPort,
} from '../puertos/puertos.js';
import { itemsBase, nombrePorDefecto } from './reglas.js';

type Tx = Prisma.TransactionClient;

/**
 * RF-1: la obra nace cuando Administración valida la seña (Constitución I),
 * una sola vez por presupuesto: la restricción única de presupuesto_id hace
 * que un reintento, aun en paralelo, no cree otra.
 */
@Injectable()
export class CreacionObras {
  private readonly log = new Logger(CreacionObras.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly cambios: CambiosDeEstado,
    private readonly parametros: ParametrosObras,
    @Inject(RELOJ) private readonly reloj: RelojPort,
    @Inject(DOCUMENTOS) private readonly documentos: DocumentosPort,
    @Inject(GENERADOR_TAREAS) private readonly tareas: GeneradorTareasPort,
  ) {}

  @OnOutboxMessage(EVENTOS_COBROS.senaValidada, { consumer: 'obras' })
  async alValidarSena(e: SenaValidada): Promise<void> {
    const obraId = await this.crear(e.presupuestoId);
    if (!obraId) return;
    // CA-1.2 y CA-1.3: carpetas y propuesta de tareas (017, 006 y 007).
    await this.documentos.alCrearObra({
      obraId,
      presupuestoId: e.presupuestoId,
      cuotaSenaId: e.cuotaId,
    });
    await this.tareas.solicitar(obraId);
  }

  /** Devuelve el id de la obra creada, o null si ya existía. */
  private async crear(presupuestoId: string): Promise<string | null> {
    const p = await this.prisma.presupuesto.findUniqueOrThrow({
      where: { id: presupuestoId },
      include: {
        obraCreada: { select: { id: true } },
        relevamiento: {
          include: { ambientes: { orderBy: { createdAt: 'asc' } } },
        },
        ambientes: { orderBy: { orden: 'asc' } },
      },
    });
    if (p.obraCreada) return null;
    const r = p.relevamiento;
    const ambientes = r
      ? r.ambientes.map((a) => ({ tipo: a.tipo, nombre: a.nombre }))
      : p.ambientes.map((a) => ({ tipo: null, nombre: a.nombre }));
    const fechaLimite = masDias(
      hoyEnArgentina(this.reloj.ahora()),
      this.parametros.diasChecklist,
    );
    try {
      const obraId = await this.prisma.$transaction(async (tx) => {
        const obra = await tx.obra.create({
          data: {
            nombre: nombrePorDefecto(
              r?.tipoInmueble,
              r?.direccion ?? p.direccion,
            ),
            clienteId: p.clienteId,
            presupuestoId: p.id,
            mesesGarantia: this.garantia(p.variables),
            ficha: {
              create: {
                direccion: r?.direccion ?? p.direccion,
                superficieTotal: r?.superficieTotal,
                superficieIntervenir: r?.superficieIntervenir,
                tipoInmueble: r?.tipoInmueble,
                piso: r?.piso,
                ascensor: r?.ascensor,
                estructura: r?.estructura,
                estadoPrevio: r?.estadoPrevio,
                servicios: r?.servicios ?? Prisma.DbNull,
                acopio: r?.acopio,
                reglamento: r?.reglamento ?? Prisma.DbNull,
              },
            },
            checklist: {
              create: itemsBase(ambientes).map((i) => ({ ...i, fechaLimite })),
            },
          },
        });
        await this.cambios.alta(tx, obra.id);
        await this.outbox.add(tx, {
          topic: EVENTOS_OBRAS.creada,
          key: `obra-${obra.id}`,
          payload: {
            obraId: obra.id,
            presupuestoId: p.id,
            clienteId: p.clienteId,
          } satisfies EventoObra,
        });
        return obra.id;
      });
      this.outbox.notify();
      return obraId;
    } catch (e) {
      // Otro reintento la creó primero.
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        this.log.debug(`La obra del presupuesto ${p.id} ya existía`);
        return null;
      }
      throw e;
    }
  }

  /** meses_garantia del presupuesto (003, plan §6.1) o el parámetro. */
  private garantia(variables: Prisma.JsonValue): number {
    const v = (variables as Record<string, unknown> | null)?.meses_garantia;
    const n = Number(v);
    return v != null && v !== '' && Number.isInteger(n) && n >= 0
      ? n
      : this.parametros.garantiaMeses;
  }
}
