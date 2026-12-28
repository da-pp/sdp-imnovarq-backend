import { Inject, Injectable, Logger } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { hoyEnArgentina } from '../../cobros/disparadores/fechas.js';
import { AccesoObras } from '../../obras/acceso.js';
import { aDia, aDiaONull, aFecha } from '../dias.js';
import {
  EVENTOS_CRONOGRAMA,
  type FinCambiado,
  type TareasMovidas,
} from '../eventos.js';
import { ErrorMotor, programar, type Resultado } from '../motor/programar.js';
import { marcarHito, quitarHito } from '../hitos/marcar.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import {
  type Auditable,
  asignarItems,
  dividir,
  fijarMonto,
  unir,
} from '../../tareas/armado/armado.js';
import { editablePlan, eliminable } from '../../tareas/dominio/estados.js';
import type { Cambio, LoteDeCambios } from './esquemas.js';
import { type EstadoCronograma, LectorCronograma } from './estado.js';

type Tx = Prisma.TransactionClient;

/** Un solo candado para todas las obras: cuida a los contratistas compartidos (RF-5). */
const CANDADO_CRONOGRAMA = 6006;

/**
 * Estados de obra en que el cronograma se edita y se recalcula. Con la obra
 * suspendida el plan queda congelado: al reanudar se corre N días hábiles
 * (CA-7.2) y se recalcula con lo que haya cambiado (feriados, horarios). Así
 * el corrimiento no se suma a otro hecho durante la suspensión (N-026, H2).
 */
export const ESTADOS_EDITABLES = ['PENDIENTE_DE_INICIO', 'EN_CURSO'] as const;

/** Lo que ve el cliente cuando cambia el fin (plan S4). */
export const MOTIVOS_CLIENTE = {
  AJUSTE: 'Ajuste del cronograma de la obra.',
  SUSPENSION: 'Reprogramación por suspensión de la obra.',
  ADICIONAL: 'Adicional aprobado.',
  EXTERNO: 'Reprogramación por cambios de fechas de la obra.',
  // 007: sin decir qué tarea ni por qué (el cliente no ve tareas).
  BLOQUEO: 'Reprogramación por un imprevisto en la obra.',
  // 009 CA-5.2: el cliente no ve pedidos ni proveedores.
  ENTREGA: 'Reprogramación por una entrega de materiales.',
  // 014 (plan §6.7): el cliente no ve proveedores.
  ENCARGO: 'Reprogramación por la entrega de un encargo.',
} as const;

export type Calculo = { estado: EstadoCronograma; resultado: Resultado };

class Simulacion extends Error {
  constructor(readonly valor: unknown) {
    super('simulación');
  }
}

/** El motor, con sus errores como errores de la API. */
export function calcular(estado: EstadoCronograma): Calculo {
  try {
    return {
      estado,
      resultado: programar({
        ancla: estado.ancla,
        calendario: estado.calendario,
        tareas: estado.tareas,
        dependencias: estado.dependencias,
        ocupacionAjena: estado.ocupacionAjena,
      }),
    };
  } catch (e) {
    if (e instanceof ErrorMotor)
      throw new ErrorNegocio(e.codigo, undefined, { tareas: e.tareas });
    throw e;
  }
}

/**
 * RF-1 a RF-6: aplica un lote de cambios de la Arquitecta y recalcula la obra
 * entera en una transacción; con `simular` no guarda nada. También
 * recalcula por causas externas (ficha, feriados, reanudación, entregas).
 */
@Injectable()
export class CambiosCronograma {
  private readonly log = new Logger(CambiosCronograma.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly acceso: AccesoObras,
    private readonly lector: LectorCronograma,
    private readonly auditoria: AuditoriaService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  hoy() {
    return aDia(hoyEnArgentina(this.reloj.ahora()));
  }

  /** Candado y lectura; 404 sin cronograma. */
  async abrir(tx: Tx, obraId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CANDADO_CRONOGRAMA})`;
    if (!(await tx.cronograma.findUnique({ where: { obraId } })))
      throw new ErrorNegocio(
        'NO_ENCONTRADO',
        'La obra todavía no tiene cronograma',
      );
  }

  /**
   * Lote de la Arquitecta. Un conflicto de contratista con otra obra se
   * rechaza con el detalle (CA-5.3). `vista` arma la respuesta dentro de la
   * transacción (así la simulación devuelve lo calculado).
   */
  async aplicar<V>(
    u: UsuarioActual,
    obraId: string,
    lote: LoteDeCambios,
    vista: (tx: Tx, c: Calculo) => Promise<V>,
  ): Promise<V> {
    const obra = await this.acceso.obra(u, obraId);
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    if (!(ESTADOS_EDITABLES as readonly string[]).includes(obra.estado))
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        obra.estado === 'SUSPENDIDA'
          ? 'Con la obra suspendida el cronograma queda congelado hasta reanudarla'
          : 'La obra ya no admite cambios de cronograma',
      );
    try {
      const r = await this.prisma.$transaction(
        async (tx) => {
          await this.abrir(tx, obraId);
          const cron = await tx.cronograma.findUniqueOrThrow({
            where: { obraId },
          });
          if (cron.version !== lote.version)
            throw new ErrorNegocio('CRONOGRAMA_MODIFICADO');
          const auditables: Auditable[] = [];
          for (const c of lote.cambios) {
            const a = await this.uno(
              tx,
              obraId,
              obra.presupuestoId,
              obra.estado,
              c,
            );
            if (a) auditables.push(a);
          }
          // Spec 007: unir, dividir y montos editados quedan auditados.
          for (const a of auditables)
            await this.auditoria.registrar(
              {
                accion: a.accion,
                usuarioId: u.id,
                entidad: 'tarea',
                entidadId: a.tareaId,
                obraId,
                detalle: {
                  antes: a.antes,
                  despues: a.despues,
                } as Prisma.InputJsonValue,
              },
              tx,
            );
          const calculo = calcular(
            await this.lector.leer(tx, obraId, this.hoy()),
          );
          const conflictos = calculo.resultado.conflictos;
          if (conflictos.length)
            throw new ErrorNegocio('CONFLICTO_CONTRATISTA', undefined, {
              conflictos: await this.detallarConflictos(tx, conflictos),
            });
          if (lote.simular) throw new Simulacion(await vista(tx, calculo));
          await this.persistir(tx, calculo, MOTIVOS_CLIENTE.AJUSTE);
          return vista(tx, calculo);
        },
        { timeout: 20_000 },
      );
      this.outbox.notify();
      return r;
    } catch (e) {
      if (e instanceof Simulacion) return e.valor as V;
      if ((e as { code?: string }).code === 'P2002')
        throw new ErrorNegocio(
          'CONFLICTO',
          'Ya existe una tarea o etapa con ese id',
        );
      throw e;
    }
  }

  /**
   * Recálculo por una causa externa: se guarda aunque haya conflictos (no hay
   * a quién devolverlos) y los devuelve para avisar. Sin cronograma o con la
   * obra cerrada, no hace nada.
   */
  async recalcular(
    obraId: string,
    motivoCliente: string,
    antes?: (tx: Tx) => Promise<void>,
  ): Promise<Calculo | null> {
    const r = await this.prisma.$transaction(
      async (tx) => {
        const obra = await tx.obra.findUnique({
          where: { id: obraId },
          select: { estado: true },
        });
        const cron = await tx.cronograma.findUnique({ where: { obraId } });
        if (
          !obra ||
          !cron ||
          !(ESTADOS_EDITABLES as readonly string[]).includes(obra.estado)
        )
          return null;
        await this.abrir(tx, obraId);
        await antes?.(tx);
        let calculo: Calculo;
        try {
          calculo = calcular(await this.lector.leer(tx, obraId, this.hoy()));
        } catch (e) {
          // Una tarea que ya no entra: queda como estaba hasta que la Arquitecta la ajuste.
          this.log.warn(
            `No se pudo recalcular la obra ${obraId}: ${(e as Error).message}`,
          );
          return null;
        }
        await this.persistir(tx, calculo, motivoCliente);
        return calculo;
      },
      { timeout: 20_000 },
    );
    this.outbox.notify();
    return r;
  }

  /** Conflictos con nombres de obra y tarea, para mostrarlos (CA-5.3). */
  async detallarConflictos(tx: Tx, conflictos: Resultado['conflictos']) {
    const tareas = await tx.tarea.findMany({
      where: {
        id: { in: conflictos.flatMap((c) => [c.tareaId, c.tareaAjenaId]) },
      },
      select: {
        id: true,
        titulo: true,
        obra: { select: { id: true, nombre: true } },
      },
    });
    const t = new Map(tareas.map((x) => [x.id, x]));
    return conflictos.map((c) => ({
      tareaId: c.tareaId,
      tarea: t.get(c.tareaId)?.titulo ?? '',
      contratistaId: c.contratistaId,
      fecha: c.fecha,
      turno: c.turno,
      obraId: c.obraId,
      obra: t.get(c.tareaAjenaId)?.obra.nombre ?? '',
      tareaAjenaId: c.tareaAjenaId,
      tareaAjena: t.get(c.tareaAjenaId)?.titulo ?? '',
    }));
  }

  /**
   * Guarda fechas, turnos y fin estimado (sin tocar la versión de la obra);
   * con línea base vigente, avisa a los contratistas movidos y al cliente si
   * cambió el fin (CA-11.3).
   */
  async persistir(
    tx: Tx,
    { estado, resultado }: Calculo,
    motivoCliente: string,
  ) {
    const obraId = estado.obraId;
    const previas = await tx.tarea.findMany({
      where: { obraId },
      select: {
        id: true,
        titulo: true,
        inicio: true,
        fin: true,
        contratistaPrevistoId: true,
        estado: true,
      },
    });
    const antes = new Map(previas.map((t) => [t.id, t]));
    // 007 CA-2.5: también los cambios de turno con las mismas fechas.
    const turnosAntes = new Map<string, Set<string>>();
    for (const o of await tx.ocupacionTarea.findMany({
      where: { obraId },
      select: { tareaId: true, fecha: true, turno: true },
    }))
      turnosAntes.set(
        o.tareaId,
        (turnosAntes.get(o.tareaId) ?? new Set()).add(
          `${aDia(o.fecha)}|${o.turno}`,
        ),
      );
    const obra = await tx.obra.findUniqueOrThrow({
      where: { id: obraId },
      select: { fechaFinEstimada: true },
    });
    for (const p of resultado.tareas) {
      const a = antes.get(p.id);
      if (aDiaONull(a?.inicio) !== p.inicio || aDiaONull(a?.fin) !== p.fin)
        await tx.tarea.update({
          where: { id: p.id },
          data: {
            inicio: p.inicio ? aFecha(p.inicio) : null,
            fin: p.fin ? aFecha(p.fin) : null,
            // Fechas nuevas: las alertas vuelven a correr.
            avisoInicioPara: null,
            avisoVencePara: null,
          },
        });
    }
    await tx.ocupacionTarea.deleteMany({ where: { obraId } });
    const contratista = new Map(
      estado.tareas.map((t) => [t.id, t.contratistaId ?? null]),
    );
    const filas = resultado.tareas.flatMap((p) =>
      p.turnos.map((a) => ({
        tareaId: p.id,
        fecha: aFecha(a.fecha),
        turno: a.turno,
        horas: new Prisma.Decimal(a.horas),
        obraId,
        contratistaId: contratista.get(p.id) ?? null,
      })),
    );
    if (filas.length) await tx.ocupacionTarea.createMany({ data: filas });
    const finAnterior = aDiaONull(obra.fechaFinEstimada);
    if (resultado.fin && resultado.fin !== finAnterior)
      await tx.obra.update({
        where: { id: obraId },
        data: { fechaFinEstimada: aFecha(resultado.fin) },
      });
    await tx.cronograma.update({
      where: { obraId },
      data: { version: { increment: 1 }, recalculadoEn: new Date() },
    });

    // Avisos al contratista solo de tareas ya enviadas (007 CA-2.0: el
    // previsto es un borrador). Sin línea base, solo Asignada y Aceptada
    // (CA-2.5); con la obra planificada en firme, todas las abiertas (006 S8).
    const conBase = (await tx.lineaBase.count({ where: { obraId } })) > 0;
    const avisables: readonly string[] = conBase
      ? ['ASIGNADA', 'ACEPTADA', 'EN_CURSO', 'BLOQUEADA', 'CON_CORRECCIONES']
      : ['ASIGNADA', 'ACEPTADA'];
    const mismosTurnos = (
      id: string,
      turnos: { fecha: string; turno: string }[],
    ) => {
      const previos = turnosAntes.get(id) ?? new Set<string>();
      return (
        previos.size === turnos.length &&
        turnos.every((x) => previos.has(`${x.fecha}|${x.turno}`))
      );
    };
    const movidas = resultado.tareas.flatMap((p) => {
      const a = antes.get(p.id);
      const c = contratista.get(p.id);
      return c &&
        a &&
        avisables.includes(a.estado) &&
        p.inicio &&
        p.fin &&
        (aDiaONull(a.inicio) !== p.inicio ||
          aDiaONull(a.fin) !== p.fin ||
          !mismosTurnos(p.id, p.turnos))
        ? [
            {
              tareaId: p.id,
              contratistaId: c,
              titulo: a.titulo,
              inicio: p.inicio,
              fin: p.fin,
            },
          ]
        : [];
    });
    if (movidas.length)
      await this.outbox.add(tx, {
        topic: EVENTOS_CRONOGRAMA.tareasMovidas,
        key: `cronograma-${obraId}`,
        payload: { obraId, tareas: movidas } satisfies TareasMovidas,
      });
    if (!conBase) return;
    if (resultado.fin && finAnterior && resultado.fin !== finAnterior)
      await this.outbox.add(tx, {
        topic: EVENTOS_CRONOGRAMA.finCambiado,
        key: `cronograma-${obraId}`,
        payload: {
          obraId,
          finAnterior,
          finNuevo: resultado.fin,
          motivo: motivoCliente,
        } satisfies FinCambiado,
      });
  }

  private async tarea(tx: Tx, obraId: string, id: string) {
    const t = await tx.tarea.findUnique({ where: { id } });
    if (!t || t.obraId !== obraId)
      throw new ErrorNegocio('NO_ENCONTRADO', 'La tarea no es de esta obra');
    return t;
  }

  private async etapa(tx: Tx, obraId: string, id: string) {
    const e = await tx.etapa.findUnique({ where: { id } });
    if (!e || e.obraId !== obraId)
      throw new ErrorNegocio('NO_ENCONTRADO', 'La etapa no es de esta obra');
    return e;
  }

  private async siguienteOrden(tx: Tx, obraId: string) {
    const m = await tx.tarea.aggregate({
      where: { obraId },
      _max: { orden: true },
    });
    return (m._max.orden ?? 0) + 1;
  }

  private async uno(
    tx: Tx,
    obraId: string,
    presupuestoId: string,
    estadoObra: string,
    c: Cambio,
  ): Promise<Auditable | void> {
    switch (c.tipo) {
      case 'mover':
        await this.tarea(tx, obraId, c.tareaId);
        await tx.tarea.update({
          where: { id: c.tareaId },
          data: {
            noAntesDe: c.noAntesDe ? aFecha(c.noAntesDe) : null,
            version: { increment: 1 },
          },
        });
        return;
      case 'duracion':
        await this.tarea(tx, obraId, c.tareaId);
        await tx.tarea.update({
          where: { id: c.tareaId },
          data: {
            duracionHoras:
              c.horas === null ? null : new Prisma.Decimal(c.horas),
            duracionAjustada: true,
            version: { increment: 1 },
          },
        });
        return;
      case 'modalidad':
        await this.tarea(tx, obraId, c.tareaId);
        await tx.tarea.update({
          where: { id: c.tareaId },
          data: { modalidad: c.modalidad, version: { increment: 1 } },
        });
        return;
      case 'ruidosa':
        await this.tarea(tx, obraId, c.tareaId);
        await tx.tarea.update({
          where: { id: c.tareaId },
          data: { ruidosa: c.ruidosa, version: { increment: 1 } },
        });
        return;
      case 'renombrar':
        await this.tarea(tx, obraId, c.tareaId);
        await tx.tarea.update({
          where: { id: c.tareaId },
          data: { titulo: c.titulo, version: { increment: 1 } },
        });
        return;
      case 'contratista': {
        const t = await this.tarea(tx, obraId, c.tareaId);
        if (t.contratistaPrevistoId === c.contratistaId) return;
        // Spec 007 (CA-2.4): enviada la tarea, cambiar el contratista es reasignar.
        if (!editablePlan(t.estado))
          throw new ErrorNegocio('REASIGNACION_REQUERIDA');
        if (c.contratistaId) {
          const u = await tx.usuario.findUnique({
            where: { id: c.contratistaId },
            select: { perfil: true, estado: true },
          });
          if (!u || u.perfil !== 'CONTRATISTA' || u.estado !== 'ACTIVA')
            throw new ErrorNegocio('VALIDACION', 'Elegí un contratista activo');
        }
        await tx.tarea.update({
          where: { id: c.tareaId },
          data: {
            contratistaPrevistoId: c.contratistaId,
            version: { increment: 1 },
          },
        });
        return;
      }
      case 'crear':
        await this.etapa(tx, obraId, c.etapaId);
        await tx.tarea.create({
          data: {
            ...(c.id && { id: c.id }),
            obraId,
            titulo: c.titulo,
            etapaId: c.etapaId,
            orden: await this.siguienteOrden(tx, obraId),
            duracionHoras: c.horas ? new Prisma.Decimal(c.horas) : null,
            duracionAjustada: Boolean(c.horas),
            modalidad: c.modalidad ?? 'DIA_COMPLETO',
          },
        });
        return;
      case 'eliminar': {
        const t = await this.tarea(tx, obraId, c.tareaId);
        // Spec 007 (estados.md): solo se elimina sin enviar y sin historial.
        if (
          !eliminable(
            t.estado,
            await tx.asignacionTarea.count({ where: { tareaId: t.id } }),
          )
        )
          throw new ErrorNegocio(
            'TRANSICION_INVALIDA',
            'La tarea ya se envió a un contratista: no se puede eliminar',
          );
        // Un hito aprobado ya habilitó su cuota: no se borra con la tarea
        // (Constitución IV). Sin aprobar, se desvincula como en quitarHito.
        const hito = await tx.hito.findUnique({
          where: { tareaId: c.tareaId },
          select: { aprobadoEn: true },
        });
        if (hito?.aprobadoEn)
          throw new ErrorNegocio(
            'HITO_YA_APROBADO',
            'La tarea tiene un hito aprobado: no se puede eliminar',
          );
        await tx.tarea.delete({ where: { id: c.tareaId } });
        return;
      }
      case 'asignarItems':
        // Spec 007 (CA-1.1): enteros o con cantidad, sin pasarse del ítem.
        await asignarItems(
          tx,
          obraId,
          presupuestoId,
          c.tareaId,
          c.items ??
            (c.itemIds ?? []).map((itemId) => ({ itemId, cantidad: null })),
        );
        return;
      case 'unir':
        return unir(tx, obraId, c);
      case 'dividir':
        return dividir(tx, obraId, c);
      case 'monto':
        return fijarMonto(tx, obraId, c.tareaId, c.monto);
      case 'dependencia': {
        const p = await tx.tarea.findUnique({
          where: { id: c.predecesoraId },
          select: { obraId: true },
        });
        const s = await tx.tarea.findUnique({
          where: { id: c.sucesoraId },
          select: { obraId: true },
        });
        if (!p || !s) throw new ErrorNegocio('NO_ENCONTRADO');
        if (p.obraId !== obraId || s.obraId !== obraId)
          throw new ErrorNegocio('DEPENDENCIA_ENTRE_OBRAS');
        if (c.predecesoraId === c.sucesoraId)
          throw new ErrorNegocio('DEPENDENCIA_CIRCULAR', undefined, {
            tareas: [c.predecesoraId],
          });
        const clave = {
          predecesoraId: c.predecesoraId,
          sucesoraId: c.sucesoraId,
        };
        if (c.quitar) await tx.dependenciaTarea.deleteMany({ where: clave });
        else
          await tx.dependenciaTarea.upsert({
            where: { predecesoraId_sucesoraId: clave },
            create: clave,
            update: {},
          });
        return;
      }
      case 'crearEtapa': {
        const m = await tx.etapa.aggregate({
          where: { obraId },
          _max: { orden: true },
        });
        await tx.etapa.create({
          data: {
            ...(c.id && { id: c.id }),
            obraId,
            nombre: c.nombre,
            orden: (m._max.orden ?? 0) + 1,
          },
        });
        return;
      }
      case 'etapa':
        await this.etapa(tx, obraId, c.etapaId);
        await tx.etapa.update({
          where: { id: c.etapaId },
          data: {
            ...(c.nombre !== undefined && { nombre: c.nombre }),
            ...(c.orden !== undefined && { orden: c.orden }),
            ...(c.inicio !== undefined && {
              inicioManual: c.inicio ? aFecha(c.inicio) : null,
            }),
            ...(c.fin !== undefined && {
              finManual: c.fin ? aFecha(c.fin) : null,
            }),
          },
        });
        return;
      case 'moverTarea':
        await this.tarea(tx, obraId, c.tareaId);
        await this.etapa(tx, obraId, c.etapaId);
        await tx.tarea.update({
          where: { id: c.tareaId },
          data: {
            etapaId: c.etapaId,
            ...(c.orden !== undefined && { orden: c.orden }),
            version: { increment: 1 },
          },
        });
        return;
      case 'marcarHito':
        await marcarHito(tx, obraId, presupuestoId, c);
        return;
      case 'quitarHito':
        await quitarHito(tx, obraId, c.hitoId);
        return;
      case 'inicioPrevisto':
        if (estadoObra !== 'PENDIENTE_DE_INICIO')
          throw new ErrorNegocio(
            'TRANSICION_INVALIDA',
            'Con la obra iniciada, el inicio es el real',
          );
        await tx.cronograma.update({
          where: { obraId },
          data: { inicioPrevisto: aFecha(c.fecha) },
        });
        return;
    }
  }
}
