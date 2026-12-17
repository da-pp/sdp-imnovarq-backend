import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import sharp from 'sharp';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { Archivo } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import {
  type MetadatosSubida,
  RegistroEntidadesArchivo,
} from '../../archivos/registro.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { ParametrosTareas } from '../parametros.js';
import { esUuid, leerMetadatos } from './metadatos.js';

export const ENTIDAD_FOTO = 'tarea';
export const TIPOS_FOTO = ['image/jpeg', 'image/png', 'image/webp'] as const;
/** Estados en los que el contratista sube fotos para entregar (CA-5.1, CA-7.1). */
export const ESTADOS_CON_SUBIDA = ['EN_CURSO', 'CON_CORRECCIONES'] as const;

/**
 * Fotos de evidencia por tus (CA-5.1 y CA-5.3): las sube el contratista de la
 * tarea en curso o con correcciones, con un id de foto generado en el cliente
 * (Const. VI). El servidor las recomprime sin EXIF y guarda aparte la fecha y
 * la ubicación, que solo ve la Arquitecta (CA-6.6).
 */
@Injectable()
export class RegistroFotosTarea implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registro: RegistroEntidadesArchivo,
    private readonly parametros: ParametrosTareas,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  onModuleInit(): void {
    this.registro.registrar({
      entidad: ENTIDAD_FOTO,
      requiere: { recurso: 'evidencias', accion: 'EDITAR' },
      tamanoMaximo: this.parametros.fotoMaxBytes,
      tipos: TIPOS_FOTO,
      autorizar: (u, tareaId, m) => this.autorizar(u, tareaId, m),
      normalizar: (c, mime) => sinMetadatos(c, mime),
      alTerminar: (a, m) => this.alTerminar(a, m),
    });
  }

  private async autorizar(
    u: UsuarioActual,
    tareaId: string,
    m: MetadatosSubida,
  ) {
    if (!esUuid(m.fotoId))
      throw new ErrorNegocio('VALIDACION', 'Falta fotoId (uuid)');
    if (u.perfil !== 'CONTRATISTA') throw new ErrorNegocio('SIN_PERMISO');
    const t = esUuid(tareaId)
      ? await this.prisma.tarea.findUnique({
          where: { id: tareaId },
          include: { asignacionVigente: { select: { contratistaId: true } } },
        })
      : null;
    if (
      !t ||
      t.asignacionVigente?.contratistaId !== u.id ||
      t.contratistaPrevistoId !== u.id
    )
      throw new ErrorNegocio('NO_ENCONTRADO');
    if (!(ESTADOS_CON_SUBIDA as readonly string[]).includes(t.estado))
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'Solo se suben fotos con la tarea en curso o con correcciones',
      );
    const pendientes = await this.prisma.fotoTarea.count({
      where: { tareaId, evidenciaId: null, subidaPor: u.id },
    });
    if (pendientes >= this.parametros.fotosPorEntrega)
      throw new ErrorNegocio(
        'VALIDACION',
        `Hasta ${this.parametros.fotosPorEntrega} fotos por entrega`,
      );
  }

  private async alTerminar(a: Archivo, m: MetadatosSubida) {
    const meta = leerMetadatos(m, this.reloj.ahora());
    await this.prisma.fotoTarea.create({
      data: {
        id: m.fotoId!,
        tareaId: a.entidadId,
        archivoId: a.id,
        subidaPor: a.subidoPorId,
        recibidaEn: this.reloj.ahora(),
        ...meta,
      },
    });
  }
}

/** Recomprime sin EXIF ni otros metadatos, con la orientación ya aplicada. */
export async function sinMetadatos(
  contenido: Buffer,
  mime: string,
): Promise<Buffer> {
  const img = sharp(contenido, { failOn: 'error' }).rotate();
  if (mime === 'image/png') return img.png().toBuffer();
  if (mime === 'image/webp') return img.webp({ quality: 85 }).toBuffer();
  return img.jpeg({ quality: 85, mozjpeg: true }).toBuffer();
}
