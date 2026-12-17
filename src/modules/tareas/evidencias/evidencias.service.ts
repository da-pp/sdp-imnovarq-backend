import { Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoTareas } from '../acceso.js';
import { EVENTOS_TAREAS, type EventoTarea } from '../eventos.js';
import type { Entrega } from '../esquemas.js';
import { ParametrosTareas } from '../parametros.js';
import { aplicarTransicion, validarTransicion } from '../transiciones.js';

type Tx = Prisma.TransactionClient;

type FilaFoto = Prisma.FotoTareaGetPayload<{ include: { archivo: true } }>;

/** La ubicación solo para la Arquitecta (CA-6.6). */
function vistaFoto(f: FilaFoto, conUbicacion: boolean) {
  return {
    id: f.id,
    nombre: f.archivo.nombre,
    mime: f.archivo.mime,
    bytes: f.archivo.bytes,
    miniatura: Boolean(f.archivo.miniaturaKey),
    tomadaEn: (f.tomadaEn ?? f.recibidaEn).toISOString(),
    origenFecha: f.origenFecha,
    publicada: f.publicada,
    ...(conUbicacion && {
      ubicacion:
        f.latitud && f.longitud
          ? {
              latitud: f.latitud.toString(),
              longitud: f.longitud.toString(),
              precisionM: f.precisionM,
              origen: f.origenUbicacion,
            }
          : null,
    }),
  };
}

/**
 * RF-5 y CA-7.1: fotos por ronda y entregas. El contratista ve solo las de su
 * asignación vigente (el nuevo no ve rondas anteriores, CA-9.2), sin
 * ubicación; la Arquitecta, todas con ubicación.
 */
@Injectable()
export class EvidenciasTarea {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly acceso: AccesoTareas,
    private readonly archivos: ArchivosService,
    private readonly parametros: ParametrosTareas,
  ) {}

  /** Filtro de fotos que `u` puede ver en la tarea. */
  private async alcance(
    u: UsuarioActual,
    tareaId: string,
  ): Promise<Prisma.FotoTareaWhereInput> {
    const t = await this.acceso.tarea(u, tareaId);
    if (u.perfil === 'ARQUITECTA') return { tareaId };
    if (u.perfil !== 'CONTRATISTA') throw new ErrorNegocio('NO_ENCONTRADO');
    return {
      tareaId,
      OR: [
        { evidenciaId: null, subidaPor: u.id },
        { evidencia: { asignacionId: t.asignacionVigenteId ?? '' } },
      ],
    };
  }

  async listar(u: UsuarioActual, tareaId: string) {
    const where = await this.alcance(u, tareaId);
    const conUbicacion = u.perfil === 'ARQUITECTA';
    const [fotos, evidencias] = await Promise.all([
      this.prisma.fotoTarea.findMany({
        where,
        include: { archivo: true },
        orderBy: [{ recibidaEn: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.evidenciaTarea.findMany({
        where: {
          tareaId,
          ...(u.perfil === 'CONTRATISTA' && {
            asignacion: { vigenteDe: { id: tareaId } },
          }),
        },
        include: { revision: true },
        orderBy: { ronda: 'asc' },
      }),
    ]);
    return {
      rondas: evidencias.map((e) => ({
        id: e.id,
        ronda: e.ronda,
        tipo: e.tipo,
        comentario: e.comentario,
        entregadaEn: e.entregadaEn.toISOString(),
        revision: e.revision
          ? {
              resultado: e.revision.resultado,
              comentario: e.revision.comentario,
              fecha: e.revision.fecha.toISOString(),
            }
          : null,
        fotos: fotos
          .filter((f) => f.evidenciaId === e.id)
          .map((f) => vistaFoto(f, conUbicacion)),
      })),
      sinEntregar: fotos
        .filter((f) => f.evidenciaId === null)
        .map((f) => vistaFoto(f, conUbicacion)),
    };
  }

  async descargar(
    u: UsuarioActual,
    tareaId: string,
    fotoId: string,
    miniatura: boolean,
  ) {
    const where = await this.alcance(u, tareaId);
    const f = await this.prisma.fotoTarea.findFirst({
      where: { AND: [where, { id: fotoId }] },
    });
    if (!f) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.archivos.contenido(f.archivoId, miniatura);
  }

  /** Solo las sin entregar, y solo quien las subió. */
  async borrar(u: UsuarioActual, tareaId: string, fotoId: string) {
    await this.acceso.delContratista(u, tareaId);
    const f = await this.prisma.fotoTarea.findFirst({
      where: { id: fotoId, tareaId, subidaPor: u.id },
    });
    if (!f) throw new ErrorNegocio('NO_ENCONTRADO');
    if (f.evidenciaId)
      throw new ErrorNegocio('TRANSICION_INVALIDA', 'La foto ya fue entregada');
    await this.prisma.fotoTarea.delete({ where: { id: f.id } });
    await this.archivos.borrar(f.archivoId);
  }

  /**
   * CA-5.1, CA-5.2 y CA-7.1: ronda n con comentario y al menos una foto;
   * ENTREGA desde En curso, CORRECCION desde Con correcciones. Idempotente
   * por el id de la ronda.
   */
  async entregar(u: UsuarioActual, tareaId: string, pedido: Entrega) {
    await this.acceso.delContratista(u, tareaId);
    const previa = await this.prisma.evidenciaTarea.findUnique({
      where: { id: pedido.id },
    });
    if (previa) {
      if (previa.tareaId !== tareaId || previa.contratistaId !== u.id)
        throw new ErrorNegocio('VALIDACION', 'El id de la entrega ya se usó');
      const t = await this.prisma.tarea.findUniqueOrThrow({
        where: { id: tareaId },
      });
      return {
        tareaId,
        estado: t.estado,
        version: t.version,
        ronda: previa.ronda,
      };
    }
    const fotoIds = [...new Set(pedido.fotoIds)];
    if (!fotoIds.length) throw new ErrorNegocio('FOTO_REQUERIDA');
    if (fotoIds.length > this.parametros.fotosPorEntrega)
      throw new ErrorNegocio(
        'VALIDACION',
        `Hasta ${this.parametros.fotosPorEntrega} fotos por entrega`,
      );
    const r = await this.prisma.$transaction(async (tx) => {
      const { tarea, destino } = await validarTransicion(
        tx,
        tareaId,
        'ENTREGAR',
        pedido.version,
      );
      const a = tarea.asignacionVigenteId
        ? await tx.asignacionTarea.findUnique({
            where: { id: tarea.asignacionVigenteId },
          })
        : null;
      if (!a || a.contratistaId !== u.id)
        throw new ErrorNegocio('NO_ENCONTRADO');
      const fotos = await tx.fotoTarea.findMany({
        where: {
          id: { in: fotoIds },
          tareaId,
          subidaPor: u.id,
          evidenciaId: null,
        },
        select: { id: true },
      });
      if (fotos.length !== fotoIds.length)
        throw new ErrorNegocio(
          'VALIDACION',
          'Alguna foto no es de esta tarea o ya fue entregada',
        );
      const ronda = (await tx.evidenciaTarea.count({ where: { tareaId } })) + 1;
      const e = await tx.evidenciaTarea.create({
        data: {
          id: pedido.id,
          tareaId,
          asignacionId: a.id,
          contratistaId: u.id,
          ronda,
          tipo: tarea.estado === 'CON_CORRECCIONES' ? 'CORRECCION' : 'ENTREGA',
          comentario: pedido.comentario,
        },
      });
      await tx.fotoTarea.updateMany({
        where: { id: { in: fotoIds } },
        data: { evidenciaId: e.id },
      });
      await aplicarTransicion(tx, tarea, destino, {
        usuarioId: u.id,
        contratistaId: u.id,
      });
      await this.outbox.add(tx, {
        topic: EVENTOS_TAREAS.entregada,
        key: `tarea-${tareaId}`,
        payload: {
          obraId: tarea.obraId,
          tareaId,
          contratistaId: u.id,
          usuarioId: u.id,
          motivo: pedido.comentario,
        } satisfies EventoTarea,
      });
      return { tareaId, estado: destino, version: tarea.version + 1, ronda };
    });
    this.outbox.notify();
    return r;
  }
}
