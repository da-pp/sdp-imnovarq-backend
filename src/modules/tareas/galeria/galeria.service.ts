import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoObras } from '../../obras/acceso.js';

const porFecha = (
  a: { id: string; fecha: string },
  b: { id: string; fecha: string },
) => b.fecha.localeCompare(a.fecha) || a.id.localeCompare(b.id);

/** Fecha de una foto en la galería: la de toma o, si no hay, la de recepción. */
const FECHA = Prisma.sql`coalesce(f.tomada_en, f.recibida_en)`;

/** Quienes ven la galería (RF-10): el cliente, su contacto, el Diseñador y la Arquitecta. */
const PERFILES = ['ARQUITECTA', 'CLIENTE', 'CONTACTO', 'DISENADOR'];

/**
 * RF-10: fotos publicadas de la obra (CA-6.5), más recientes primero y
 * filtrables por etapa. Nunca la tarea, el monto ni la ubicación (CA-10.3); del
 * contratista, solo nombre, apellido y si tiene foto (CA-10.2).
 */
@Injectable()
export class GaleriaObra {
  constructor(
    private readonly prisma: PrismaService,
    private readonly obras: AccesoObras,
    private readonly archivos: ArchivosService,
  ) {}

  private async obra(u: UsuarioActual, obraId: string) {
    if (!PERFILES.includes(u.perfil)) throw new ErrorNegocio('SIN_PERMISO');
    return this.obras.obra(u, obraId);
  }

  async listar(
    u: UsuarioActual,
    obraId: string,
    pagina: { etapaId?: string; limite: number; antesDe?: string },
  ) {
    await this.obra(u, obraId);
    // El orden (fecha de toma o de recepción, más recientes primero; desempata
    // el id) y el corte de la página van en SQL; el detalle, solo de la página
    // pedida (plan §9).
    const etapa = pagina.etapaId
      ? Prisma.sql`AND t.etapa_id = ${pagina.etapaId}::uuid`
      : Prisma.empty;
    const c = pagina.antesDe
      ? await this.prisma.fotoTarea.findFirst({
          where: { id: pagina.antesDe, publicada: true, tarea: { obraId } },
          select: { id: true, tomadaEn: true, recibidaEn: true },
        })
      : null;
    // Un cursor que ya no está (foto despublicada) vuelve a empezar: no hay huecos ni errores.
    const desde = c
      ? Prisma.sql`AND (${FECHA} < ${c.tomadaEn ?? c.recibidaEn}
          OR (${FECHA} = ${c.tomadaEn ?? c.recibidaEn} AND f.id > ${c.id}::uuid))`
      : Prisma.empty;
    const ids = (
      await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT f.id FROM fotos_tarea f JOIN tareas t ON t.id = f.tarea_id
        WHERE f.publicada AND t.obra_id = ${obraId}::uuid ${etapa} ${desde}
        ORDER BY ${FECHA} DESC, f.id ASC
        LIMIT ${pagina.limite}`
    ).map((f) => f.id);
    const fotos = await this.prisma.fotoTarea.findMany({
      where: { id: { in: ids } },
      include: {
        archivo: { select: { miniaturaKey: true } },
        tarea: { select: { etapa: { select: { id: true, nombre: true } } } },
        evidencia: { select: { contratistaId: true } },
      },
    });
    const contratistas = new Map(
      (
        await this.prisma.usuario.findMany({
          where: {
            id: {
              in: [
                ...new Set(
                  fotos
                    .map((f) => f.evidencia?.contratistaId)
                    .filter((x) => x !== undefined),
                ),
              ],
            },
          },
          select: {
            id: true,
            nombre: true,
            apellido: true,
            // CA-10.2 y 010 CA-5.3: la foto de perfil del legajo.
            legajo: { select: { fotoArchivoId: true } },
          },
        })
      ).map((c) => [
        c.id,
        {
          id: c.id,
          nombre: c.nombre,
          apellido: c.apellido,
          tieneFoto: c.legajo?.fotoArchivoId != null,
        },
      ]),
    );
    return fotos
      .map((f) => ({
        id: f.id,
        fecha: (f.tomadaEn ?? f.recibidaEn).toISOString(),
        etapa: f.tarea.etapa
          ? { id: f.tarea.etapa.id, nombre: f.tarea.etapa.nombre }
          : null,
        contratista:
          f.evidencia && contratistas.has(f.evidencia.contratistaId)
            ? contratistas.get(f.evidencia.contratistaId)!
            : null,
        miniatura: Boolean(f.archivo.miniaturaKey),
      }))
      .sort(porFecha);
  }

  /** CA-10.1: etapas con fotos publicadas, en el orden de la obra, para filtrar. */
  async etapas(u: UsuarioActual, obraId: string) {
    await this.obra(u, obraId);
    return this.prisma.etapa.findMany({
      where: {
        obraId,
        tareas: { some: { fotos: { some: { publicada: true } } } },
      },
      orderBy: { orden: 'asc' },
      select: { id: true, nombre: true },
    });
  }

  async foto(
    u: UsuarioActual,
    obraId: string,
    fotoId: string,
    miniatura: boolean,
  ) {
    await this.obra(u, obraId);
    const f = await this.prisma.fotoTarea.findFirst({
      where: { id: fotoId, publicada: true, tarea: { obraId } },
      select: { archivoId: true },
    });
    if (!f) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.archivos.contenido(f.archivoId, miniatura);
  }

  /**
   * CA-10.2 y 010 CA-5.3: foto de perfil del legajo, solo de un contratista
   * con alguna foto publicada en esta obra (si no, 404). La miniatura si ya
   * está; si no, la foto (sin EXIF desde la subida).
   */
  async fotoContratista(u: UsuarioActual, obraId: string, usuarioId: string) {
    await this.obra(u, obraId);
    const enLaObra = await this.prisma.fotoTarea.findFirst({
      where: {
        publicada: true,
        tarea: { obraId },
        evidencia: { contratistaId: usuarioId },
      },
      select: { id: true },
    });
    const legajo = enLaObra
      ? await this.prisma.legajo.findUnique({
          where: { usuarioId },
          select: {
            foto: { select: { id: true, miniaturaKey: true } },
          },
        })
      : null;
    if (!legajo?.foto)
      throw new ErrorNegocio(
        'NO_ENCONTRADO',
        'El contratista no tiene foto de perfil',
      );
    return this.archivos.contenido(
      legajo.foto.id,
      legajo.foto.miniaturaKey !== null,
    );
  }
}
