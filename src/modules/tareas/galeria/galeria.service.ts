import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoObras } from '../../obras/acceso.js';

/** Quienes ven la galería (RF-10): el cliente, su contacto, el Diseñador y la Arquitecta. */
const PERFILES = ['ARQUITECTA', 'CLIENTE', 'CONTACTO', 'DISENADOR'];

/**
 * RF-10: fotos publicadas de la obra (CA-6.5), más recientes primero y
 * filtrables por etapa. Nunca la tarea, el monto ni la ubicación (CA-10.3); del
 * contratista, solo nombre y apellido (CA-10.2).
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

  async listar(u: UsuarioActual, obraId: string, etapaId?: string) {
    await this.obra(u, obraId);
    const fotos = await this.prisma.fotoTarea.findMany({
      where: {
        publicada: true,
        tarea: { obraId, ...(etapaId && { etapaId }) },
      },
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
          select: { id: true, nombre: true, apellido: true },
        })
      ).map((c) => [c.id, c]),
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
            ? {
                ...contratistas.get(f.evidencia.contratistaId)!,
                // La foto de perfil llega con los legajos (010).
                tieneFoto: false,
              }
            : null,
        miniatura: Boolean(f.archivo.miniaturaKey),
      }))
      .sort(
        (a, b) => b.fecha.localeCompare(a.fecha) || a.id.localeCompare(b.id),
      );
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

  /** CA-10.2: foto de perfil del contratista; hasta los legajos (010) no hay. */
  async fotoContratista(
    u: UsuarioActual,
    obraId: string,
    _usuarioId: string,
  ): Promise<never> {
    await this.obra(u, obraId);
    throw new ErrorNegocio(
      'NO_ENCONTRADO',
      'El contratista no tiene foto de perfil',
    );
  }
}
