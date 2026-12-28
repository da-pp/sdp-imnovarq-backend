import { Injectable } from '@nestjs/common';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoEncargos, esUuid, exigirArquitecta } from '../acceso.js';
import { exigirArchivoDocumento } from '../archivos/registro.js';
import { admiteDocumentos } from '../dominio/obra.js';
import type { NuevoDocumento } from '../esquemas.js';
import { tareasDeInstalacion } from '../instalaciones.js';
import { bloquearObraCompartida } from '../transiciones.js';

const INCLUDE_DOCUMENTO = {
  archivo: { select: { id: true, nombre: true, mime: true } },
  sucesor: { select: { id: true } },
} as const;

type DocumentoConArchivo = {
  id: string;
  encargoId: string;
  tipo: 'PLANO' | 'ESPECIFICACION';
  titulo: string;
  archivoId: string;
  reemplazaId: string | null;
  createdAt: Date;
  archivo: { id: string; nombre: string; mime: string };
  sucesor: { id: string } | null;
};

/** Documento (plan §6.8), igual que en la vista del encargo. */
export const documentoVista = (d: DocumentoConArchivo) => ({
  id: d.id,
  tipo: d.tipo,
  titulo: d.titulo,
  archivo: { id: d.archivo.id, nombre: d.archivo.nombre, mime: d.archivo.mime },
  subidoEn: d.createdAt,
  reemplazado: d.sucesor !== null,
  reemplazaId: d.reemplazaId,
});

/**
 * Planos y especificaciones del encargo (CA-4.1, H11): los sube la
 * Arquitecta, son inmutables y se versionan por reemplazo. La descarga sirve
 * un documento del encargo o el plano de una partida aceptada con el alcance
 * del rol; el contratista que instala ve solo los planos desde su tarea
 * (CA-4.2, H16).
 */
@Injectable()
export class DocumentosEncargos {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoEncargos,
    private readonly auditoria: AuditoriaService,
    private readonly archivos: ArchivosService,
  ) {}

  /** POST /encargos/:id/documentos: alta idempotente con el id del cliente. */
  async crear(
    u: UsuarioActual,
    encargoId: string,
    d: NuevoDocumento,
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    const { encargoId: id, obra } = await this.acceso.encargoConObra(
      u,
      encargoId,
    );
    return altaIdempotente({
      id: d.id,
      buscar: (docId) =>
        this.prisma.documentoEncargo.findUnique({
          where: { id: docId },
          include: INCLUDE_DOCUMENTO,
        }),
      igual: (g) =>
        mismoCuerpo(
          {
            encargoId: id,
            tipo: d.tipo,
            titulo: d.titulo,
            archivoId: d.archivoId,
            reemplazaId: d.reemplazaId,
          },
          {
            encargoId: g.encargoId,
            tipo: g.tipo,
            titulo: g.titulo,
            archivoId: g.archivoId,
            reemplazaId: g.reemplazaId,
          },
        ),
      publicar: documentoVista,
      crear: () =>
        this.prisma.$transaction(async (tx) => {
          if (!admiteDocumentos(await bloquearObraCompartida(tx, obra.id)))
            throw new ErrorNegocio(
              'TRANSICION_INVALIDA',
              'Con la obra cancelada no se suben documentos',
            );
          await exigirArchivoDocumento(tx, id, d.archivoId, u);
          if (d.reemplazaId) {
            // T019 (R2): dos reemplazos en paralelo se serializan; el segundo
            // ve el sucesor (409) y no choca con el UNIQUE de reemplaza_id.
            await tx.$executeRaw`
              SELECT 1 FROM documentos_encargo WHERE id = ${d.reemplazaId}::uuid FOR UPDATE`;
            const anterior = await tx.documentoEncargo.findUnique({
              where: { id: d.reemplazaId },
              include: { sucesor: { select: { id: true } } },
            });
            if (!anterior || anterior.encargoId !== id)
              throw new ErrorNegocio(
                'VALIDACION',
                'reemplazaId: no es un documento de este encargo',
              );
            if (anterior.sucesor)
              throw new ErrorNegocio(
                'TRANSICION_INVALIDA',
                'Ese documento ya fue reemplazado',
              );
          }
          const doc = await tx.documentoEncargo.create({
            data: {
              ...(d.id && { id: d.id }),
              encargoId: id,
              tipo: d.tipo,
              titulo: d.titulo,
              archivoId: d.archivoId,
              reemplazaId: d.reemplazaId ?? null,
              subidoPor: u.id,
            },
            include: INCLUDE_DOCUMENTO,
          });
          await this.auditoria.registrar(
            {
              accion: 'ENCARGO_DOCUMENTO_SUBIDO',
              usuarioId: u.id,
              contexto,
              entidad: 'documento-encargo',
              entidadId: doc.id,
              obraId: obra.id,
              detalle: {
                encargoId: id,
                tipo: d.tipo,
                archivoId: d.archivoId,
                reemplazaId: d.reemplazaId ?? null,
              },
            },
            tx,
          );
          return documentoVista(doc);
        }),
    });
  }

  /** Planos de las partidas aceptadas del presupuesto del encargo, por archivo. */
  private async planosDePartida(presupuestoId: string) {
    const partidas = await this.prisma.partida.findMany({
      where: { presupuestoId, estado: 'ACEPTADA', planoKey: { not: null } },
      select: { titulo: true, planoKey: true },
      orderBy: { numero: 'asc' },
    });
    if (partidas.length === 0) return [];
    const archivos = await this.prisma.archivo.findMany({
      where: { storageKey: { in: partidas.map((q) => q.planoKey!) } },
      select: { id: true, storageKey: true },
    });
    const porClave = new Map(archivos.map((a) => [a.storageKey, a.id]));
    return partidas.flatMap((q) => {
      const archivoId = porClave.get(q.planoKey!);
      return archivoId ? [{ archivoId, titulo: q.titulo }] : [];
    });
  }

  /**
   * GET /encargos/:id/archivos/:archivoId: un documento del encargo o el plano
   * de una partida aceptada, con el alcance del rol; cualquier otro, 404.
   */
  async archivo(u: UsuarioActual, encargoId: string, archivoId: string) {
    const { encargoId: id } = await this.acceso.encargoConObra(u, encargoId);
    if (!esUuid(archivoId)) throw new ErrorNegocio('NO_ENCONTRADO');
    const e = await this.prisma.encargo.findUniqueOrThrow({
      where: { id },
      select: { presupuestoId: true },
    });
    const doc = await this.prisma.documentoEncargo.findFirst({
      where: { encargoId: id, archivoId },
      select: { id: true },
    });
    if (
      !doc &&
      !(await this.planosDePartida(e.presupuestoId)).some(
        (p) => p.archivoId === archivoId,
      )
    )
      throw new ErrorNegocio('NO_ENCONTRADO');
    return this.archivos.abrir(archivoId);
  }

  /**
   * Encargos cuya instalación incluye la tarea, si `u` es el contratista con
   * la asignación vigente; si no, 404 (CA-4.2).
   */
  private async planosDeTarea(u: UsuarioActual, tareaId: string) {
    if (u.perfil !== 'CONTRATISTA' || !esUuid(tareaId))
      throw new ErrorNegocio('NO_ENCONTRADO');
    const t = await this.prisma.tarea.findUnique({
      where: { id: tareaId },
      select: {
        obraId: true,
        asignacionVigente: {
          select: { contratistaId: true, cerradaEn: true },
        },
      },
    });
    const a = t?.asignacionVigente;
    if (!t || !a || a.contratistaId !== u.id || a.cerradaEn)
      throw new ErrorNegocio('NO_ENCONTRADO');
    const es = await this.prisma.encargo.findMany({
      where: { obraId: t.obraId },
      select: {
        id: true,
        titulo: true,
        presupuestoId: true,
        documentos: {
          where: { tipo: 'PLANO', sucesor: { is: null } },
          select: { titulo: true, archivoId: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const instalaciones = await tareasDeInstalacion(this.prisma, es);
    const suyos = es.filter((e) =>
      (instalaciones.get(e.id) ?? []).includes(tareaId),
    );
    if (suyos.length === 0) throw new ErrorNegocio('NO_ENCONTRADO');
    const r = [];
    for (const e of suyos)
      r.push({
        encargoId: e.id,
        titulo: e.titulo,
        planos: [
          ...e.documentos.map((d) => ({
            archivoId: d.archivoId,
            titulo: d.titulo,
            origen: 'DOCUMENTO' as const,
          })),
          ...(await this.planosDePartida(e.presupuestoId)).map((p) => ({
            ...p,
            origen: 'PARTIDA' as const,
          })),
        ],
      });
    return r;
  }

  /** GET /tareas/:tareaId/planos-encargo: solo planos, sin especificaciones ni montos. */
  listarDeTarea(u: UsuarioActual, tareaId: string) {
    return this.planosDeTarea(u, tareaId);
  }

  /** GET /tareas/:tareaId/planos-encargo/:archivoId. */
  async archivoDeTarea(u: UsuarioActual, tareaId: string, archivoId: string) {
    const encargos = await this.planosDeTarea(u, tareaId);
    if (!encargos.some((e) => e.planos.some((p) => p.archivoId === archivoId)))
      throw new ErrorNegocio('NO_ENCONTRADO');
    return this.archivos.abrir(archivoId);
  }
}
