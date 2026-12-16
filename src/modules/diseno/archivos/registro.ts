import { Injectable, type OnModuleInit } from '@nestjs/common';
import { getDocumentProxy } from 'unpdf';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Archivo } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { sinMetadatos } from '../../archivos/imagenes.js';
import { RegistroEntidadesArchivo } from '../../archivos/registro.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoDiseno } from '../acceso.js';
import {
  limiteDe,
  MIME_PDF,
  MIMES_IMAGEN,
  MIMES_MODELO,
  tipoDeArchivo,
} from '../dominio/archivos.js';
import { ParametrosDiseno } from '../parametros.js';

export const ENTIDAD_VERSION = 'diseno-version';
export const ENTIDAD_ADJUNTO = 'diseno-adjunto';

/** Cuenta las páginas de un PDF; null si no se puede leer. */
export async function paginasDePdf(contenido: Buffer): Promise<number | null> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(contenido));
    return pdf.numPages;
  } catch {
    return null;
  }
}

/**
 * Subidas tus del diseño (CA-1.1b, CA-3.2):
 * - `diseno-version`: el Diseñador sube imágenes, PDF y modelos a un borrador
 *   suyo; hasta 30 por versión y con límite por tipo. Las imágenes quedan
 *   derechas y sin EXIF; los modelos se guardan en stream.
 * - `diseno-adjunto`: foto de referencia de un mensaje, sin EXIF (ubicación).
 */
@Injectable()
export class RegistroArchivosDiseno implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registro: RegistroEntidadesArchivo,
    private readonly archivos: ArchivosService,
    private readonly acceso: AccesoDiseno,
    private readonly parametros: ParametrosDiseno,
  ) {}

  private get limites() {
    return {
      imagenMaxBytes: this.parametros.imagenMaxBytes,
      modeloMaxBytes: this.parametros.modeloMaxBytes,
    };
  }

  onModuleInit(): void {
    this.registro.registrar({
      entidad: ENTIDAD_VERSION,
      requiere: { recurso: 'diseno', accion: 'EDITAR' },
      tamanoMaximo: Math.max(
        this.parametros.imagenMaxBytes,
        this.parametros.modeloMaxBytes,
      ),
      tamanoMaximoPara: (mime) => limiteDe(mime, this.limites) ?? 0,
      tipos: [...MIMES_IMAGEN, MIME_PDF, ...MIMES_MODELO],
      porStreaming: (mime) => tipoDeArchivo(mime) === 'MODELO',
      autorizar: (u, vid) => this.autorizarVersion(u, vid),
      normalizar: (c, mime) =>
        tipoDeArchivo(mime) === 'IMAGEN'
          ? sinMetadatos(c, mime)
          : Promise.resolve(c),
      alTerminar: (a) => this.alTerminarVersion(a),
    });
    this.registro.registrar({
      entidad: ENTIDAD_ADJUNTO,
      idDelCliente: true,
      // Comparten Dis (E), Arq y el cliente (A): `autorizar` pide la de cada uno.
      requiere: { recurso: 'diseno', accion: 'LEER' },
      tamanoMaximo: this.parametros.imagenMaxBytes,
      tipos: MIMES_IMAGEN,
      autorizar: (u, vid) => this.autorizarAdjunto(u, vid),
      normalizar: (c, mime) => sinMetadatos(c, mime),
    });
  }

  private async autorizarVersion(u: UsuarioActual, versionId: string) {
    const { version, obra, rol } = await this.acceso.version(u, versionId);
    this.acceso.exigirRol(rol, 'DIS');
    this.acceso.exigirEscritura(obra);
    if (version.estado !== 'BORRADOR')
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'Solo se suben archivos a un borrador',
      );
    const n = await this.prisma.archivoVersionDiseno.count({
      where: { versionId },
    });
    if (n >= this.parametros.archivosPorVersion)
      throw new ErrorNegocio(
        'VALIDACION',
        `Hasta ${this.parametros.archivosPorVersion} archivos por versión`,
      );
  }

  /** Lo registra en la versión; si ya no es un borrador, el archivo se descarta. */
  private async alTerminarVersion(a: Archivo) {
    const tipo = tipoDeArchivo(a.mime);
    if (!tipo) throw new ErrorNegocio('VALIDACION', 'Tipo no admitido');
    let paginas: number | null = null;
    if (tipo === 'PDF') {
      const { contenido } = await this.archivos.contenido(a.id);
      paginas = await paginasDePdf(contenido);
      if (!paginas)
        throw new ErrorNegocio('VALIDACION', 'No se pudo leer el PDF');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM versiones_diseno WHERE id = ${a.entidadId}::uuid FOR UPDATE`;
      const v = await tx.versionDiseno.findUnique({
        where: { id: a.entidadId },
      });
      if (v?.estado !== 'BORRADOR')
        throw new ErrorNegocio(
          'TRANSICION_INVALIDA',
          'La versión ya no es un borrador',
        );
      const n = await tx.archivoVersionDiseno.count({
        where: { versionId: v.id },
      });
      if (n >= this.parametros.archivosPorVersion)
        throw new ErrorNegocio(
          'VALIDACION',
          `Hasta ${this.parametros.archivosPorVersion} archivos por versión`,
        );
      const max = await tx.archivoVersionDiseno.aggregate({
        where: { versionId: v.id },
        _max: { orden: true },
      });
      await tx.archivoVersionDiseno.create({
        data: {
          versionId: v.id,
          archivoId: a.id,
          tipo,
          paginas,
          orden: (max._max.orden ?? 0) + 1,
        },
      });
    });
  }

  /** Quien puede escribir en el hilo de esa versión, con el ambiente abierto. */
  private async autorizarAdjunto(u: UsuarioActual, versionId: string) {
    const { version, obra, rol } = await this.acceso.version(u, versionId);
    await this.acceso.exigirEscribir(u, rol);
    this.acceso.exigirEscritura(obra);
    if (version.ambiente.estado !== 'ABIERTO')
      throw new ErrorNegocio('AMBIENTE_CERRADO');
  }
}
