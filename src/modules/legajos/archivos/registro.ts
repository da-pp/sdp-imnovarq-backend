import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { sinMetadatos } from '../../archivos/imagenes.js';
import { RegistroEntidadesArchivo } from '../../archivos/registro.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { esUuid, exigirAdministracion } from '../acceso.js';
import { ParametrosLegajos } from '../parametros.js';

export const ENTIDAD_FOTO_LEGAJO = 'legajo-foto';
export const ENTIDAD_DOCUMENTO_LEGAJO = 'legajo-documento';

const IMAGENES = ['image/jpeg', 'image/png', 'image/webp'] as const;
const CON_PDF = [...IMAGENES, 'application/pdf'] as const;

/** Carpeta del legajo en el almacenamiento (H22). */
export const carpetaDeLegajo = (legajoId: string) => `legajo-${legajoId}`;

/** Las imágenes se recomprimen sin EXIF ni ubicación; el PDF queda como llegó. */
const normalizar = (c: Buffer, mime: string) =>
  mime === 'application/pdf' ? Promise.resolve(c) : sinMetadatos(c, mime);

/**
 * Subidas tus de la 010 (plan §6.1), con el id del archivo generado en el
 * cliente (Const. VI) y `entidadId` = legajo: la foto del legajo o de un
 * ayudante (`legajo-foto`) y los documentos (`legajo-documento`, CA-1.2). Solo
 * Administración sube; el archivo se usa después en PATCH o POST.
 */
@Injectable()
export class RegistroArchivosLegajos implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registro: RegistroEntidadesArchivo,
    private readonly parametros: ParametrosLegajos,
  ) {}

  onModuleInit(): void {
    const tamanoMaximo = this.parametros.archivoMaxBytes;
    const comun = {
      requiere: { recurso: 'legajos', accion: 'EDITAR' },
      tamanoMaximo,
      idDelCliente: true,
      autorizar: (u: UsuarioActual, legajoId: string) =>
        this.autorizar(u, legajoId),
      normalizar,
      carpeta: (legajoId: string) => Promise.resolve(carpetaDeLegajo(legajoId)),
    } as const;
    this.registro.registrar({
      ...comun,
      entidad: ENTIDAD_FOTO_LEGAJO,
      tipos: IMAGENES,
    });
    this.registro.registrar({
      ...comun,
      entidad: ENTIDAD_DOCUMENTO_LEGAJO,
      tipos: CON_PDF,
    });
  }

  private async autorizar(u: UsuarioActual, legajoId: string) {
    exigirAdministracion(u);
    const existe =
      esUuid(legajoId) &&
      (await this.prisma.legajo.count({ where: { id: legajoId } })) > 0;
    if (!existe) throw new ErrorNegocio('NO_ENCONTRADO');
  }
}
