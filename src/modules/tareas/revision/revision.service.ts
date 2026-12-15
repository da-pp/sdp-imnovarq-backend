import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { hoyEnArgentina } from '../../cobros/disparadores/fechas.js';
import { LectorCronograma } from '../../cronograma/cambios/estado.js';
import { aDia, aDiaONull } from '../../cronograma/dias.js';
import { aprobarHito } from '../../cronograma/hitos/aprobar.js';
import { AccesoTareas } from '../acceso.js';
import { avancePct } from '../dominio/avance.js';
import { tareasParaAvance } from '../dominio/lector-avance.js';
import { diasAtraso } from '../dominio/metricas.js';
import {
  EVENTOS_TAREAS,
  type EventoTarea,
  type TareaAprobada,
} from '../eventos.js';
import type { Aprobacion, Correcciones } from '../esquemas.js';
import { aplicarTransicion, validarTransicion } from '../transiciones.js';

type Tx = Prisma.TransactionClient;

/**
 * RF-6 y RF-7: la Arquitecta revisa la última ronda. Aprobar publica las
 * fotos elegidas, califica al contratista que entregó, aprueba el hito de la
 * tarea en la misma transacción (S12) y avisa; pedir correcciones la devuelve.
 */
@Injectable()
export class RevisionTareas {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly acceso: AccesoTareas,
    private readonly lector: LectorCronograma,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** La ronda que espera revisión. */
  private async ultimaRonda(tx: Tx, tareaId: string) {
    const e = await tx.evidenciaTarea.findFirst({
      where: { tareaId },
      orderBy: { ronda: 'desc' },
      include: { revision: true, fotos: { select: { id: true } } },
    });
    if (!e || e.revision)
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'No hay una entrega para revisar',
      );
    return e;
  }

  /** CA-6.2, CA-6.3 y CA-6.5. */
  async aprobar(u: UsuarioActual, tareaId: string, pedido: Aprobacion) {
    await this.acceso.deArquitecta(u, tareaId);
    const r = await this.prisma.$transaction(
      async (tx) => {
        const { tarea, destino } = await validarTransicion(
          tx,
          tareaId,
          'APROBAR',
          pedido.version,
        );
        const e = await this.ultimaRonda(tx, tareaId);
        const deLaRonda = new Set(e.fotos.map((f) => f.id));
        const publicar = [...new Set(pedido.publicar)];
        if (publicar.some((id) => !deLaRonda.has(id)))
          throw new ErrorNegocio(
            'VALIDACION',
            'Solo se publican fotos de la ronda que se aprueba',
          );
        const ahora = this.reloj.ahora();
        const hoy = aDia(hoyEnArgentina(ahora));
        if (publicar.length)
          await tx.fotoTarea.updateMany({
            where: { id: { in: publicar } },
            data: { publicada: true, publicadaEn: ahora },
          });
        await tx.revisionTarea.create({
          data: {
            tareaId,
            evidenciaId: e.id,
            resultado: 'APROBADA',
            usuarioId: u.id,
          },
        });
        const { calendario } = await this.lector.leer(tx, tarea.obraId, hoy);
        const atraso = diasAtraso(aDiaONull(tarea.fin), hoy, calendario);
        await tx.calificacionContratista.create({
          data: {
            tareaId,
            contratistaId: e.contratistaId,
            ...pedido.calificacion,
            atrasoDias: atraso,
            usuarioId: u.id,
          },
        });
        await aplicarTransicion(tx, tarea, destino, {
          usuarioId: u.id,
          contratistaId: e.contratistaId,
          extra: { aprobadaEn: ahora },
        });
        const hito = await tx.hito.findUnique({
          where: { tareaId },
          select: { id: true },
        });
        if (hito)
          await aprobarHito(
            tx,
            { outbox: this.outbox, auditoria: this.auditoria },
            {
              hitoId: hito.id,
              obraId: tarea.obraId,
              usuarioId: u.id,
              ahora,
              siYaAprobado: 'ignorar',
            },
          );
        await this.auditoria.registrar(
          {
            accion: 'TAREA_APROBADA',
            usuarioId: u.id,
            entidad: 'tarea',
            entidadId: tareaId,
            obraId: tarea.obraId,
            detalle: {
              ronda: e.ronda,
              contratistaId: e.contratistaId,
              fotosPublicadas: publicar.length,
              calificacion: pedido.calificacion,
              atrasoDias: atraso,
            },
          },
          tx,
        );
        const avance = avancePct(
          (await tareasParaAvance(tx, [tarea.obraId])).get(tarea.obraId) ?? [],
        );
        await this.outbox.add(tx, {
          topic: EVENTOS_TAREAS.aprobada,
          key: `tarea-${tareaId}`,
          payload: {
            obraId: tarea.obraId,
            tareaId,
            contratistaId: e.contratistaId,
            usuarioId: u.id,
            fotosPublicadas: publicar.length,
            avance,
          } satisfies TareaAprobada,
        });
        return {
          tareaId,
          estado: destino,
          version: tarea.version + 1,
          atrasoDias: atraso,
          hitoAprobado: Boolean(hito),
        };
      },
      { timeout: 20_000 },
    );
    this.outbox.notify();
    return r;
  }

  /** CA-6.4: con comentario; el cliente no se entera. */
  async pedirCorrecciones(
    u: UsuarioActual,
    tareaId: string,
    pedido: Correcciones,
  ) {
    await this.acceso.deArquitecta(u, tareaId);
    const r = await this.prisma.$transaction(async (tx) => {
      const { tarea, destino } = await validarTransicion(
        tx,
        tareaId,
        'PEDIR_CORRECCIONES',
        pedido.version,
      );
      const e = await this.ultimaRonda(tx, tareaId);
      await tx.revisionTarea.create({
        data: {
          tareaId,
          evidenciaId: e.id,
          resultado: 'CON_CORRECCIONES',
          comentario: pedido.comentario,
          usuarioId: u.id,
        },
      });
      await aplicarTransicion(tx, tarea, destino, {
        usuarioId: u.id,
        contratistaId: e.contratistaId,
        motivo: pedido.comentario,
      });
      await this.auditoria.registrar(
        {
          accion: 'TAREA_CORRECCIONES',
          usuarioId: u.id,
          entidad: 'tarea',
          entidadId: tareaId,
          obraId: tarea.obraId,
          detalle: { ronda: e.ronda, comentario: pedido.comentario },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_TAREAS.conCorrecciones,
        key: `tarea-${tareaId}`,
        payload: {
          obraId: tarea.obraId,
          tareaId,
          contratistaId: e.contratistaId,
          usuarioId: u.id,
          motivo: pedido.comentario,
        } satisfies EventoTarea,
      });
      return { tareaId, estado: destino, version: tarea.version + 1 };
    });
    this.outbox.notify();
    return r;
  }
}
