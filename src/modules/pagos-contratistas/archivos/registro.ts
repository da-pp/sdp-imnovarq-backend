import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { sinMetadatos } from '../../archivos/imagenes.js';
import { RegistroEntidadesArchivo } from '../../archivos/registro.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { esUuid, exigirAdministracion } from '../../legajos/acceso.js';
import { ParametrosLegajos } from '../../legajos/parametros.js';

export const ENTIDAD_COMPROBANTE_PAGO = 'pago-contratista-comprobante';

/** Carpeta única de pagos a contratistas en el almacenamiento (CA-8.3, H22). */
export const CARPETA_PAGOS_CONTRATISTAS = 'pagos-contratistas';

const TIPOS = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

/** Las imágenes se recomprimen sin EXIF ni ubicación; el PDF queda como llegó. */
const normalizar = (c: Buffer, mime: string) =>
  mime === 'application/pdf' ? Promise.resolve(c) : sinMetadatos(c, mime);

/**
 * El comprobante (transferencia o recibo firmado) es un archivo subido para
 * ese contratista que no usa ningún otro pago ni anticipo; si no, 422
 * COMPROBANTE_INVALIDO.
 */
export async function exigirComprobante(
  tx: Prisma.TransactionClient,
  contratistaId: string,
  archivoId: string,
) {
  const a = await tx.archivo.findUnique({
    where: { id: archivoId },
    include: {
      pagoContratista: { select: { id: true } },
      anticipo: { select: { id: true } },
    },
  });
  if (
    !a ||
    a.entidad !== ENTIDAD_COMPROBANTE_PAGO ||
    a.entidadId !== contratistaId ||
    a.pagoContratista ||
    a.anticipo
  )
    throw new ErrorNegocio('COMPROBANTE_INVALIDO');
}

/**
 * Subida tus de comprobantes de pagos y anticipos (plan 010 §6.3): imagen o
 * PDF, con el id del archivo generado en el cliente (Const. VI) y `entidadId`
 * = contratista. Solo Administración sube; se usa después en el POST.
 */
@Injectable()
export class RegistroArchivosPagos implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registro: RegistroEntidadesArchivo,
    private readonly parametros: ParametrosLegajos,
  ) {}

  onModuleInit(): void {
    this.registro.registrar({
      entidad: ENTIDAD_COMPROBANTE_PAGO,
      requiere: { recurso: 'pagos-contratistas', accion: 'EDITAR' },
      tamanoMaximo: this.parametros.archivoMaxBytes,
      idDelCliente: true,
      tipos: TIPOS,
      autorizar: (u, contratistaId) => this.autorizar(u, contratistaId),
      normalizar,
      carpeta: () => Promise.resolve(CARPETA_PAGOS_CONTRATISTAS),
    });
  }

  private async autorizar(u: UsuarioActual, contratistaId: string) {
    exigirAdministracion(u);
    const existe =
      esUuid(contratistaId) &&
      (await this.prisma.usuario.count({
        where: { id: contratistaId, perfil: 'CONTRATISTA' },
      })) > 0;
    if (!existe) throw new ErrorNegocio('NO_ENCONTRADO');
  }
}
