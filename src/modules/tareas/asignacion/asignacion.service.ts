import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { randomUUID } from 'node:crypto';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { hoyEnArgentina } from '../../cobros/disparadores/fechas.js';
import {
  CambiosCronograma,
  MOTIVOS_CLIENTE,
  calcular,
} from '../../cronograma/cambios/cambios.service.js';
import { LectorCronograma } from '../../cronograma/cambios/estado.js';
import { aDia, aDiaONull } from '../../cronograma/dias.js';
import {
  DISPONIBILIDAD_CONTRATISTA,
  type DisponibilidadContratistaPort,
} from '../../cronograma/puertos/puertos.js';
import { AccesoObras } from '../../obras/acceso.js';
import { AccesoTareas } from '../acceso.js';
import { type EstadoObra, obraPermite } from '../dominio/estados.js';
import { pctCorrecciones, promedioCalificacion } from '../dominio/metricas.js';
import {
  type AsignacionesEnviadas,
  EVENTOS_TAREAS,
  type TareaReasignada,
} from '../eventos.js';
import {
  HABILITACION_CONTRATISTA,
  type HabilitacionContratistaPort,
} from '../puertos/puertos.js';
import type { Envio, Reasignacion } from '../esquemas.js';
import { aplicarTransicion, validarTransicion } from '../transiciones.js';

type Tx = Prisma.TransactionClient;

export type MotivoNoEnviada =
  | 'SIN_CONTRATISTA'
  | 'YA_ENVIADA'
  | 'CONTRATISTA_INACTIVO'
  | 'CONTRATISTA_NO_HABILITADO'
  | 'CONFLICTO_CONTRATISTA';

/**
 * RF-2 y RF-9: envío de asignaciones (el previsto del Gantt es un borrador,
 * CA-2.0), candidatos con métricas (CA-2.1) y reasignación.
 */
@Injectable()
export class AsignacionTareas {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly obras: AccesoObras,
    private readonly acceso: AccesoTareas,
    private readonly cambios: CambiosCronograma,
    private readonly lector: LectorCronograma,
    @Inject(HABILITACION_CONTRATISTA)
    private readonly habilitacion: HabilitacionContratistaPort,
    @Inject(DISPONIBILIDAD_CONTRATISTA)
    private readonly disponibilidad: DisponibilidadContratistaPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  private hoy() {
    return aDia(hoyEnArgentina(this.reloj.ahora()));
  }

  /** Conflictos de contratista con otras obras, por tarea (CA-2.2). */
  private async conflictos(tx: Tx, obraId: string) {
    const c = calcular(await this.lector.leer(tx, obraId, this.hoy()));
    const detalle = await this.cambios.detallarConflictos(
      tx,
      c.resultado.conflictos,
    );
    const porTarea = new Map<string, typeof detalle>();
    for (const d of detalle)
      porTarea.set(d.tareaId, [...(porTarea.get(d.tareaId) ?? []), d]);
    return { calculo: c, porTarea };
  }

  /**
   * CA-2.0, CA-2.2, CA-2.3: envía las tareas Planificada con previsto (todas o
   * las pedidas). Las que no cumplen quedan Planificada con su motivo; las
   * demás pasan a Asignada, en una transacción con el candado del cronograma.
   */
  async enviar(u: UsuarioActual, obraId: string, pedido: Envio) {
    const obra = await this.obras.obra(u, obraId);
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    if (!obraPermite(obra.estado as EstadoObra, 'ENVIAR'))
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'La obra ya no admite asignaciones',
      );
    const envioId = randomUUID();
    const r = await this.prisma.$transaction(
      async (tx) => {
        await this.cambios.abrir(tx, obraId);
        const tareas = await tx.tarea.findMany({
          where: {
            obraId,
            ...(pedido.tareaIds
              ? { id: { in: pedido.tareaIds } }
              : {
                  estado: 'PLANIFICADA',
                  contratistaPrevistoId: { not: null },
                }),
          },
          include: {
            contratistaPrevisto: {
              select: { id: true, perfil: true, estado: true },
            },
          },
          orderBy: { orden: 'asc' },
        });
        if (pedido.tareaIds && tareas.length !== new Set(pedido.tareaIds).size)
          throw new ErrorNegocio(
            'NO_ENCONTRADO',
            'Alguna tarea no es de esta obra',
          );
        const { porTarea } = await this.conflictos(tx, obraId);
        const enviadas: {
          tareaId: string;
          contratistaId: string;
          asignacionId: string;
        }[] = [];
        const noEnviadas: {
          tareaId: string;
          motivo: MotivoNoEnviada;
          detalle?: unknown;
        }[] = [];
        let verificada = true;
        for (const t of tareas) {
          const c = t.contratistaPrevisto;
          if (t.estado !== 'PLANIFICADA') {
            noEnviadas.push({ tareaId: t.id, motivo: 'YA_ENVIADA' });
            continue;
          }
          if (!c) {
            noEnviadas.push({ tareaId: t.id, motivo: 'SIN_CONTRATISTA' });
            continue;
          }
          if (c.perfil !== 'CONTRATISTA' || c.estado !== 'ACTIVA') {
            noEnviadas.push({ tareaId: t.id, motivo: 'CONTRATISTA_INACTIVO' });
            continue;
          }
          const h = await this.habilitacion.habilitado(
            c.id,
            aDiaONull(t.inicio) ?? this.hoy(),
          );
          if (!h.verificado) verificada = false;
          if (!h.ok) {
            noEnviadas.push({
              tareaId: t.id,
              motivo: 'CONTRATISTA_NO_HABILITADO',
              detalle: { motivo: h.motivo },
            });
            continue;
          }
          const choques = porTarea.get(t.id);
          if (choques?.length) {
            noEnviadas.push({
              tareaId: t.id,
              motivo: 'CONFLICTO_CONTRATISTA',
              detalle: { conflictos: choques },
            });
            continue;
          }
          const { tarea, destino } = await validarTransicion(
            tx,
            t.id,
            'ENVIAR',
          );
          const a = await tx.asignacionTarea.create({
            data: {
              tareaId: t.id,
              contratistaId: c.id,
              enviadaPor: u.id,
              enviadaEn: this.reloj.ahora(),
            },
          });
          await aplicarTransicion(tx, tarea, destino, {
            usuarioId: u.id,
            contratistaId: c.id,
            extra: { asignacionVigente: { connect: { id: a.id } } },
          });
          await this.auditoria.registrar(
            {
              accion: 'TAREA_ASIGNACION_ENVIADA',
              usuarioId: u.id,
              entidad: 'tarea',
              entidadId: t.id,
              obraId,
              detalle: { contratistaId: c.id, asignacionId: a.id },
            },
            tx,
          );
          enviadas.push({
            tareaId: t.id,
            contratistaId: c.id,
            asignacionId: a.id,
          });
        }
        if (enviadas.length)
          await this.outbox.add(tx, {
            topic: EVENTOS_TAREAS.asignacionesEnviadas,
            key: `envio-${envioId}`,
            payload: {
              obraId,
              envioId,
              items: enviadas,
            } satisfies AsignacionesEnviadas,
          });
        return {
          enviadas: enviadas.map(({ tareaId, contratistaId }) => ({
            tareaId,
            contratistaId,
          })),
          noEnviadas,
          habilitacionVerificada: verificada,
        };
      },
      { timeout: 20_000 },
    );
    this.outbox.notify();
    return r;
  }

  /**
   * RF-9 y CA-2.4: cierra la asignación vigente y abre otra; la tarea vuelve a
   * Asignada para el nuevo contratista (también desde Rechazada, al mismo,
   * plan S3). El historial queda (CA-9.2).
   */
  async reasignar(u: UsuarioActual, tareaId: string, pedido: Reasignacion) {
    const actual = await this.acceso.deArquitecta(u, tareaId);
    const r = await this.prisma.$transaction(
      async (tx) => {
        await this.cambios.abrir(tx, actual.obraId);
        const { tarea, destino } = await validarTransicion(
          tx,
          tareaId,
          'REASIGNAR',
          pedido.version,
        );
        const anteriorId = tarea.contratistaPrevistoId;
        if (anteriorId === pedido.contratistaId && tarea.estado !== 'RECHAZADA')
          throw new ErrorNegocio(
            'VALIDACION',
            'Elegí otro contratista: ese ya tiene la tarea',
          );
        const nuevo = await tx.usuario.findUnique({
          where: { id: pedido.contratistaId },
          select: { perfil: true, estado: true },
        });
        if (
          !nuevo ||
          nuevo.perfil !== 'CONTRATISTA' ||
          nuevo.estado !== 'ACTIVA'
        )
          throw new ErrorNegocio('VALIDACION', 'Elegí un contratista activo');
        const h = await this.habilitacion.habilitado(
          pedido.contratistaId,
          aDiaONull(tarea.inicio) ?? this.hoy(),
        );
        if (!h.ok)
          throw new ErrorNegocio('CONTRATISTA_NO_HABILITADO', undefined, {
            motivo: h.motivo,
          });
        const ahora = this.reloj.ahora();
        if (tarea.asignacionVigenteId) {
          await tx.asignacionTarea.updateMany({
            where: { id: tarea.asignacionVigenteId, cerradaEn: null },
            data: { cerradaEn: ahora, motivoCierre: pedido.motivo },
          });
          await tx.asignacionTarea.updateMany({
            where: { id: tarea.asignacionVigenteId, respuesta: null },
            data: { respuesta: 'REASIGNADA', respondidaEn: ahora },
          });
        }
        // Un bloqueo abierto se cierra con la reasignación.
        await tx.bloqueoTarea.updateMany({
          where: { tareaId, desbloqueadaEn: null },
          data: {
            desbloqueadaEn: ahora,
            desbloqueadaPor: u.id,
            comentarioDesbloqueo: 'Cerrado por la reasignación de la tarea',
          },
        });
        const a = await tx.asignacionTarea.create({
          data: {
            tareaId,
            contratistaId: pedido.contratistaId,
            enviadaPor: u.id,
            enviadaEn: ahora,
          },
        });
        await aplicarTransicion(tx, tarea, destino, {
          usuarioId: u.id,
          contratistaId: pedido.contratistaId,
          motivo: pedido.motivo,
          extra: {
            asignacionVigente: { connect: { id: a.id } },
            contratistaPrevisto: { connect: { id: pedido.contratistaId } },
          },
        });
        // Con el nuevo contratista, el turno no puede chocar con otra obra (CA-2.2).
        const { calculo, porTarea } = await this.conflictos(tx, tarea.obraId);
        const choques = porTarea.get(tareaId);
        if (choques?.length)
          throw new ErrorNegocio('CONFLICTO_CONTRATISTA', undefined, {
            conflictos: choques,
          });
        await this.cambios.persistir(tx, calculo, MOTIVOS_CLIENTE.AJUSTE);
        await this.auditoria.registrar(
          {
            accion: 'TAREA_REASIGNADA',
            usuarioId: u.id,
            entidad: 'tarea',
            entidadId: tareaId,
            obraId: tarea.obraId,
            detalle: {
              anteriorId,
              contratistaId: pedido.contratistaId,
              motivo: pedido.motivo,
              desde: tarea.estado,
            },
          },
          tx,
        );
        await this.outbox.add(tx, {
          topic: EVENTOS_TAREAS.reasignada,
          key: `tarea-${tareaId}`,
          payload: {
            obraId: tarea.obraId,
            tareaId,
            contratistaId: pedido.contratistaId,
            usuarioId: u.id,
            anteriorId: anteriorId === pedido.contratistaId ? null : anteriorId,
            motivo: pedido.motivo,
          } satisfies TareaReasignada,
        });
        return {
          tareaId,
          estado: destino,
          contratistaId: pedido.contratistaId,
        };
      },
      { timeout: 20_000 },
    );
    this.outbox.notify();
    return r;
  }

  /**
   * CA-2.1: contratistas activos (del gremio cuando exista la 010) con su
   * calificación promedio, % de correcciones, días de atraso acumulados y
   * disponibilidad en los turnos de la tarea.
   */
  async candidatos(u: UsuarioActual, tareaId: string) {
    const t = await this.acceso.deArquitecta(u, tareaId);
    const gremio = await this.habilitacion.delGremio(t.rubroId);
    const contratistas = await this.prisma.usuario.findMany({
      where: {
        perfil: 'CONTRATISTA',
        estado: 'ACTIVA',
        ...(gremio && { id: { in: [...gremio] } }),
      },
      select: { id: true, nombre: true, apellido: true },
      orderBy: [{ apellido: 'asc' }, { nombre: 'asc' }],
    });
    const ids = contratistas.map((c) => c.id);
    const [calificaciones, entregadas, corregidas, propias] = await Promise.all(
      [
        this.prisma.calificacionContratista.findMany({
          where: { contratistaId: { in: ids } },
        }),
        this.prisma.evidenciaTarea.findMany({
          where: { contratistaId: { in: ids } },
          select: { contratistaId: true, tareaId: true },
          distinct: ['contratistaId', 'tareaId'],
        }),
        this.prisma.evidenciaTarea.findMany({
          where: {
            contratistaId: { in: ids },
            revision: { resultado: 'CON_CORRECCIONES' },
          },
          select: { contratistaId: true, tareaId: true },
          distinct: ['contratistaId', 'tareaId'],
        }),
        this.prisma.ocupacionTarea.findMany({
          where: { tareaId },
          select: { fecha: true },
        }),
      ],
    );
    const fechas = [...new Set(propias.map((o) => aDia(o.fecha)))];
    const ocupadas = fechas.length
      ? await this.prisma.ocupacionTarea.findMany({
          where: {
            contratistaId: { in: ids },
            obraId: { not: t.obraId },
            fecha: { in: fechas.map((f) => new Date(`${f}T00:00:00Z`)) },
          },
          select: { contratistaId: true, fecha: true },
        })
      : [];
    const res = [];
    for (const c of contratistas) {
      const cs = calificaciones.filter((x) => x.contratistaId === c.id);
      const diasOcupados = new Set(
        ocupadas
          .filter((o) => o.contratistaId === c.id)
          .map((o) => aDia(o.fecha)),
      );
      let disponible = diasOcupados.size === 0;
      for (const f of fechas)
        if (disponible && !(await this.disponibilidad.disponible(c.id, f)))
          disponible = false;
      const h = await this.habilitacion.habilitado(
        c.id,
        aDiaONull(t.inicio) ?? this.hoy(),
      );
      res.push({
        id: c.id,
        nombre: c.nombre,
        apellido: c.apellido,
        calificacion: promedioCalificacion(cs),
        pctCorrecciones: pctCorrecciones(
          entregadas.filter((x) => x.contratistaId === c.id).length,
          corregidas.filter((x) => x.contratistaId === c.id).length,
        ),
        diasAtraso: cs.reduce((s, x) => s + x.atrasoDias, 0),
        disponible,
        diasOcupados: [...diasOcupados].sort(),
        habilitado: h.ok,
        habilitacionVerificada: h.verificado,
        previsto: t.contratistaPrevistoId === c.id,
      });
    }
    return res;
  }
}
