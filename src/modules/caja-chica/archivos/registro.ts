import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { sinMetadatos } from '../../archivos/imagenes.js';
import { RegistroEntidadesArchivo } from '../../archivos/registro.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  esUuid,
  exigirAdministracion,
  exigirResponsable,
  type Tx,
} from '../acceso.js';
import { ParametrosCajaChica } from '../parametros.js';
import { exigirObraConCarga } from '../transiciones.js';

export const ENTIDAD_RECIBO = 'caja-chica-recibo';
export const ENTIDAD_COMPROBANTE = 'caja-chica-comprobante';

/** Carpeta de la caja chica de la obra, fuera de la del cliente (H12, regla 2). */
export const carpetaCajaChica = (obraId: string) => `caja-chica-${obraId}`;

const TIPOS = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

/** Las imágenes se recomprimen sin EXIF ni ubicación; el PDF queda como llegó (H4). */
const normalizar = (c: Buffer, mime: string) =>
  mime === 'application/pdf' ? Promise.resolve(c) : sinMetadatos(c, mime);

/**
 * Recibo de un gasto (regla 1): archivo `caja-chica-recibo` de esa obra,
 * subido por quien carga y sin usar; si no, 422 COMPROBANTE_INVALIDO.
 */
export async function exigirRecibo(
  tx: Tx,
  obraId: string,
  archivoId: string,
  u: UsuarioActual,
) {
  const a = await tx.archivo.findUnique({
    where: { id: archivoId },
    include: { gastoCajaChica: { select: { id: true } } },
  });
  if (
    !a ||
    a.entidad !== ENTIDAD_RECIBO ||
    a.entidadId !== obraId ||
    a.subidoPorId !== u.id ||
    a.gastoCajaChica
  )
    throw new ErrorNegocio('COMPROBANTE_INVALIDO');
}

/**
 * Comprobante de asignación, ampliación o reintegro (H7): archivo
 * `caja-chica-comprobante` de esa obra que no usa ningún otro movimiento; si
 * no, 422 COMPROBANTE_INVALIDO.
 */
export async function exigirComprobante(
  tx: Tx,
  obraId: string,
  archivoId: string,
) {
  const a = await tx.archivo.findUnique({
    where: { id: archivoId },
    include: {
      fondoCajaChica: { select: { id: true } },
      ampliacionCajaChica: { select: { id: true } },
      reintegroCajaChica: { select: { id: true } },
    },
  });
  if (
    !a ||
    a.entidad !== ENTIDAD_COMPROBANTE ||
    a.entidadId !== obraId ||
    a.fondoCajaChica ||
    a.ampliacionCajaChica ||
    a.reintegroCajaChica
  )
    throw new ErrorNegocio('COMPROBANTE_INVALIDO');
}

/**
 * Subidas tus de la caja chica (plan 011 §6.1, §6.2), con el id del archivo
 * generado en el cliente (Const. VI) y `entidadId` = obra:
 * - recibo del gasto: lo sube el responsable del fondo, con `caja-chica/LEER`
 *   (H1), con la obra en un estado que admite cargas (CA-2.4);
 * - comprobante de entrega, ampliación o reintegro: Administración, en
 *   cualquier estado de la obra (el reintegro se permite siempre, CA-3.3).
 */
@Injectable()
export class RegistroArchivosCajaChica implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registro: RegistroEntidadesArchivo,
    private readonly parametros: ParametrosCajaChica,
  ) {}

  onModuleInit(): void {
    const comun = {
      tamanoMaximo: this.parametros.archivoMaxBytes,
      idDelCliente: true,
      tipos: TIPOS,
      normalizar,
      carpeta: (obraId: string) => Promise.resolve(carpetaCajaChica(obraId)),
    };
    this.registro.registrar({
      ...comun,
      entidad: ENTIDAD_RECIBO,
      requiere: { recurso: 'caja-chica', accion: 'LEER' },
      autorizar: (u, obraId) => this.autorizarRecibo(u, obraId),
    });
    this.registro.registrar({
      ...comun,
      entidad: ENTIDAD_COMPROBANTE,
      requiere: { recurso: 'caja-chica', accion: 'EDITAR' },
      autorizar: (u, obraId) => this.autorizarComprobante(u, obraId),
    });
  }

  private async autorizarRecibo(u: UsuarioActual, obraId: string) {
    const f = esUuid(obraId)
      ? await this.prisma.fondoCajaChica.findUnique({
          where: { obraId },
          select: { responsableId: true, obra: { select: { estado: true } } },
        })
      : null;
    if (!f) throw new ErrorNegocio('NO_ENCONTRADO');
    exigirResponsable(u, f);
    exigirObraConCarga(f.obra);
  }

  private async autorizarComprobante(u: UsuarioActual, obraId: string) {
    exigirAdministracion(u);
    const existe =
      esUuid(obraId) &&
      (await this.prisma.obra.count({ where: { id: obraId } })) > 0;
    if (!existe) throw new ErrorNegocio('NO_ENCONTRADO');
  }
}
