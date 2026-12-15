import { Injectable, Logger } from '@nestjs/common';
import { OnOutboxMessage, Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { hoyEnArgentina } from '../../cobros/disparadores/fechas.js';
import { AccesoObras } from '../../obras/acceso.js';
import { EVENTOS_OBRAS, type EventoObra } from '../../obras/eventos.js';
import { CambiosCronograma, calcular } from '../cambios/cambios.service.js';
import { ESTADOS_EDITABLES } from '../cambios/cambios.service.js';
import { LectorCronograma } from '../cambios/estado.js';
import { aDia, aFecha } from '../dias.js';
import { esDiaDeObra, sumarDias } from '../motor/calendario.js';
import { recalcularMontos } from '../../tareas/armado/armado.js';
import { proponer } from './reglas.js';

type Tx = Prisma.TransactionClient;

/**
 * RF-1 y RF-8: al crearse la obra, la propuesta de etapas, tareas y
 * dependencias desde el presupuesto aceptado, ya programada desde el primer
 * día de obra posible (plan S6). Idempotente: una obra con cronograma no se
 * vuelve a generar.
 */
@Injectable()
export class GeneracionCronograma {
  private readonly log = new Logger(GeneracionCronograma.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly acceso: AccesoObras,
    private readonly cambios: CambiosCronograma,
    private readonly lector: LectorCronograma,
    private readonly auditoria: AuditoriaService,
  ) {}

  @OnOutboxMessage(EVENTOS_OBRAS.creada, { consumer: 'cronograma' })
  async alCrearObra({ obraId }: EventoObra): Promise<void> {
    if (!(await this.generar(obraId)))
      this.log.debug(`La obra ${obraId} ya tenía cronograma`);
  }

  /** Obras anteriores a la 006 (su `obra.creada` no tuvo consumidor). */
  async aPedido(u: UsuarioActual, obraId: string): Promise<void> {
    const obra = await this.acceso.obra(u, obraId);
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    if (!(ESTADOS_EDITABLES as readonly string[]).includes(obra.estado))
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'La obra ya no admite cronograma',
      );
    if (!(await this.generar(obraId, u.id)))
      throw new ErrorNegocio('CRONOGRAMA_YA_GENERADO');
  }

  /** true si lo generó; false si ya existía. */
  async generar(obraId: string, usuarioId?: string): Promise<boolean> {
    const hecho = await this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cronograma-${obraId}`}))`;
        if (await tx.cronograma.findUnique({ where: { obraId } })) return false;
        const obra = await tx.obra.findUniqueOrThrow({
          where: { id: obraId },
          select: { presupuestoId: true, createdAt: true },
        });
        const ambientes = await tx.ambientePresupuesto.findMany({
          where: { presupuestoId: obra.presupuestoId },
          include: { items: { include: { rubro: true } } },
        });
        const partidas = await tx.partida.findMany({
          where: { presupuestoId: obra.presupuestoId, estado: 'ACEPTADA' },
        });
        const cantidadDe = new Map(
          ambientes.flatMap((a) =>
            a.items.map((i) => [i.id, i.cantidad.toString()] as const),
          ),
        );
        const propuesta = proponer({
          items: ambientes.flatMap((a) =>
            a.items.map((i) => ({
              id: i.id,
              ambienteId: a.id,
              ambiente: a.nombre,
              ambienteOrden: a.orden,
              rubroId: i.rubroId,
              rubro: i.rubro.nombre,
              rubroOrden: i.rubro.orden,
              etapa: i.rubro.etapaDefecto,
              cantidad: i.cantidad.toString(),
              rendimiento: i.rendimiento?.toString() ?? null,
            })),
          ),
          partidas,
        });
        await tx.cronograma.create({
          data: {
            obraId,
            inicioPrevisto: aFecha(await this.primerDia(tx, obra.createdAt)),
          },
        });
        const etapaId = new Map<string, string>();
        for (const e of propuesta.etapas) {
          const creada = await tx.etapa.create({
            data: { obraId, nombre: e.nombre, orden: e.orden },
          });
          etapaId.set(e.clave, creada.id);
        }
        const tareaId = new Map<string, string>();
        for (const t of propuesta.tareas) {
          const creada = await tx.tarea.create({
            data: {
              obraId,
              titulo: t.titulo,
              rubroId: t.rubroId,
              ambientePresupuestoId: t.ambienteId,
              ambiente: t.ambiente,
              etapaId: etapaId.get(t.etapa) as string,
              orden: t.orden,
              duracionHoras: t.horas ? new Prisma.Decimal(t.horas) : null,
              duracionCalculada: t.horas ? new Prisma.Decimal(t.horas) : null,
              partidaId: t.partidaId ?? null,
            },
          });
          tareaId.set(t.clave, creada.id);
          if (t.itemIds.length)
            await tx.tareaItem.createMany({
              data: t.itemIds.map((itemPresupuestoId) => ({
                tareaId: creada.id,
                itemPresupuestoId,
                cantidad: cantidadDe.get(itemPresupuestoId) as string,
              })),
            });
        }
        // Spec 007 (CA-1.2): monto por defecto = costo de mano de obra de sus ítems.
        await recalcularMontos(tx, [...tareaId.values()]);
        if (propuesta.dependencias.length)
          await tx.dependenciaTarea.createMany({
            data: propuesta.dependencias.map((d) => ({
              predecesoraId: tareaId.get(d.predecesora) as string,
              sucesoraId: tareaId.get(d.sucesora) as string,
            })),
          });
        // Sin línea base todavía: no avisa a nadie (plan S8).
        await this.cambios.persistir(
          tx,
          calcular(await this.lector.leer(tx, obraId, this.cambios.hoy())),
          '',
        );
        // La generación a pedido queda auditada (plan §3-IV, T044).
        if (usuarioId)
          await this.auditoria.registrar(
            {
              accion: 'CRONOGRAMA_GENERADO',
              usuarioId,
              entidad: 'obra',
              entidadId: obraId,
              obraId,
            },
            tx,
          );
        return true;
      },
      { timeout: 30_000 },
    );
    this.outbox.notify();
    return hecho;
  }

  /** S6: el próximo día de obra (no feriado ni domingo) desde el alta. */
  private async primerDia(tx: Tx, creada: Date) {
    const hoy = this.cambios.hoy();
    // El día del alta en Argentina, no en UTC (T044, H11).
    const alta = aDia(hoyEnArgentina(creada));
    const desde = hoy > alta ? hoy : alta;
    const feriados = new Set(
      (
        await tx.feriado.findMany({
          where: { fecha: { gte: aFecha(desde) } },
          select: { fecha: true },
        })
      ).map((f) => f.fecha.toISOString().slice(0, 10)),
    );
    let d = sumarDias(desde, 1);
    while (!esDiaDeObra(d, { feriados, permitidas: null, ruido: null }))
      d = sumarDias(d, 1);
    return d;
  }
}
