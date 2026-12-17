import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoDiseno } from '../acceso.js';
import { enVisor } from '../dominio/archivos.js';

/**
 * CA-1.4: los archivos de una versión, y los adjuntos de sus hilos, se bajan
 * por la API con el alcance de la versión. Imagen y PDF en línea; los modelos
 * como descarga.
 */
@Injectable()
export class DescargasDiseno {
  constructor(
    private readonly prisma: PrismaService,
    private readonly archivos: ArchivosService,
    private readonly acceso: AccesoDiseno,
  ) {}

  async abrir(
    u: UsuarioActual,
    versionId: string,
    archivoId: string,
    miniatura: boolean,
  ) {
    const { rol } = await this.acceso.version(u, versionId);
    const propio = await this.prisma.archivoVersionDiseno.findFirst({
      where: { versionId, archivoId },
    });
    let enLinea = true;
    if (propio) enLinea = enVisor(propio.tipo);
    else {
      // Adjunto de un mensaje de un marcador que el perfil ve.
      const m = await this.prisma.mensajeMarcador.findFirst({
        where: {
          adjuntoArchivoId: archivoId,
          marcador: {
            versionId,
            ...(rol === 'CLI' ? { interno: false } : {}),
          },
        },
      });
      if (!m) throw new ErrorNegocio('NO_ENCONTRADO');
    }
    const r = await this.archivos.abrir(archivoId, miniatura);
    return {
      ...r,
      disposicion:
        enLinea || miniatura
          ? 'inline'
          : `attachment; filename="${encodeURIComponent(r.archivo.nombre)}"`,
    };
  }
}
