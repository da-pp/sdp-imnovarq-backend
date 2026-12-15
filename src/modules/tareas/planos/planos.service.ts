import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { tipoReal } from '../../archivos/tipos.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoTareas } from '../acceso.js';
import { editableAlcance } from '../dominio/estados.js';

/** Como los adjuntos de la ficha (005): imagen o PDF, hasta 10 MB. */
export const TAMANO_MAXIMO_PLANO = 10 * 1024 * 1024;
const ENTIDAD = 'tarea-plano';

export type ArchivoSubido = { originalname: string; buffer: Buffer };

const vista = (a: {
  id: string;
  nombre: string;
  mime: string;
  bytes: number;
  createdAt: Date;
}) => ({
  id: a.id,
  nombre: a.nombre,
  mime: a.mime,
  bytes: a.bytes,
  createdAt: a.createdAt.toISOString(),
});

/** CA-1.2 y CA-3.1: planos de la tarea; los sube la Arquitecta y los ve el contratista asignado. */
@Injectable()
export class PlanosTarea {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoTareas,
    private readonly archivos: ArchivosService,
  ) {}

  async listar(u: UsuarioActual, tareaId: string) {
    await this.lector(u, tareaId);
    const as = await this.prisma.archivo.findMany({
      where: { entidad: ENTIDAD, entidadId: tareaId },
      orderBy: { createdAt: 'asc' },
    });
    return as.map(vista);
  }

  async subir(
    u: UsuarioActual,
    tareaId: string,
    archivo: ArchivoSubido | undefined,
  ) {
    const t = await this.acceso.deArquitecta(u, tareaId);
    if (!editableAlcance(t.estado))
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'La tarea ya está aprobada',
      );
    const mime = archivo ? tipoReal(archivo.buffer) : null;
    if (
      !archivo ||
      !mime ||
      mime === 'image/heic' ||
      archivo.buffer.length > TAMANO_MAXIMO_PLANO
    )
      throw new ErrorNegocio('ARCHIVO_INVALIDO');
    const a = await this.archivos.registrar({
      entidad: ENTIDAD,
      entidadId: tareaId,
      nombre: archivo.originalname || 'plano',
      mime,
      contenido: archivo.buffer,
      subidoPorId: u.id,
    });
    return vista(a);
  }

  async descargar(u: UsuarioActual, tareaId: string, archivoId: string) {
    await this.lector(u, tareaId);
    await this.propio(tareaId, archivoId);
    return this.archivos.contenido(archivoId);
  }

  async borrar(u: UsuarioActual, tareaId: string, archivoId: string) {
    const t = await this.acceso.deArquitecta(u, tareaId);
    if (!editableAlcance(t.estado))
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'La tarea ya está aprobada',
      );
    await this.propio(tareaId, archivoId);
    await this.archivos.borrar(archivoId);
  }

  /** La Arquitecta y el contratista de la tarea (Administración no: sin planos). */
  private async lector(u: UsuarioActual, tareaId: string) {
    const t = await this.acceso.tarea(u, tareaId);
    if (u.perfil !== 'ARQUITECTA' && u.perfil !== 'CONTRATISTA')
      throw new ErrorNegocio('NO_ENCONTRADO');
    return t;
  }

  private async propio(tareaId: string, archivoId: string) {
    const a = await this.prisma.archivo.findUnique({
      where: { id: archivoId },
    });
    if (!a || a.entidad !== ENTIDAD || a.entidadId !== tareaId)
      throw new ErrorNegocio('NO_ENCONTRADO');
  }
}
