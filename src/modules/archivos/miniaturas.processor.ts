import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import sharp from 'sharp';
import {
  ALMACENAMIENTO,
  type AlmacenamientoPort,
} from '../../common/puertos.js';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import { ArchivosService, COLA_ARCHIVOS } from './archivos.service.js';
import { SubidasTus } from './subidas.js';

/** Worker de archivos: miniaturas de las fotos y limpieza de subidas vencidas. */
@Processor(COLA_ARCHIVOS)
export class ArchivosProcesador extends WorkerHost {
  private readonly logger = new Logger(ArchivosProcesador.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ALMACENAMIENTO) private readonly almacenamiento: AlmacenamientoPort,
    private readonly subidas: SubidasTus,
    private readonly archivos: ArchivosService,
  ) {
    super();
  }

  async process(job: Job<{ archivoId?: string }>): Promise<void> {
    if (job.name === 'limpiar-subidas') return this.subidas.limpiar();
    if (job.name === 'miniatura' && job.data.archivoId)
      return this.miniatura(job.data.archivoId);
  }

  private async miniatura(archivoId: string): Promise<void> {
    const archivo = await this.prisma.archivo.findUnique({
      where: { id: archivoId },
    });
    if (!archivo || archivo.miniaturaKey) return;
    // La carpeta del original (H9): en Drive la key es un id, sin carpeta.
    // La decide la entidad (010, H22); por defecto, la del cliente.
    let carpeta: string;
    try {
      carpeta = await this.archivos.carpetaDe(
        archivo.entidad,
        archivo.entidadId,
      );
    } catch (e) {
      if (e instanceof ErrorNegocio) return; // la entidad ya no existe
      throw e;
    }
    let miniatura: Buffer;
    try {
      miniatura = await sharp(
        await this.almacenamiento.descargar(archivo.storageKey),
      )
        .rotate()
        .resize(480, 480, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 75 })
        .toBuffer();
    } catch {
      // Formato que sharp no decodifica (p. ej. algunas HEIC): queda sin miniatura.
      this.logger.warn('No se pudo generar la miniatura de un archivo');
      return;
    }
    const { key } = await this.almacenamiento.guardar({
      nombre: 'miniatura.webp',
      tipo: 'image/webp',
      contenido: miniatura,
      carpeta,
    });
    const { count } = await this.prisma.archivo.updateMany({
      where: { id: archivoId, miniaturaKey: null },
      data: { miniaturaKey: key },
    });
    if (!count) await this.almacenamiento.borrar(key);
  }
}
