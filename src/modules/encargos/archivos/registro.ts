import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ArchivoInvalido422 } from '../../../common/errores/archivo-invalido-422.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { carpetaDeCliente } from '../../archivos/archivos.service.js';
import { sinMetadatos } from '../../archivos/imagenes.js';
import { RegistroEntidadesArchivo } from '../../archivos/registro.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  AccesoEncargos,
  esUuid,
  exigirAdministracion,
  exigirArquitecta,
} from '../acceso.js';
import { admiteDocumentos } from '../dominio/obra.js';
import { ParametrosEncargos } from '../parametros.js';

type Tx = Prisma.TransactionClient;

export const ENTIDAD_DOCUMENTO = 'encargo-documento';
export const ENTIDAD_COMPROBANTE_PROVEEDOR = 'encargo-pago-proveedor';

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
 * Archivo de un documento (CA-4.1, plan §6.2): `encargo-documento` de ese
 * encargo, subido por quien registra y sin usar; si no, 422 ARCHIVO_INVALIDO.
 */
export async function exigirArchivoDocumento(
  tx: Tx,
  encargoId: string,
  archivoId: string,
  u: UsuarioActual,
) {
  const a = await tx.archivo.findUnique({
    where: { id: archivoId },
    include: { documentoEncargo: { select: { id: true } } },
  });
  if (
    !a ||
    a.entidad !== ENTIDAD_DOCUMENTO ||
    a.entidadId !== encargoId ||
    a.subidoPorId !== u.id ||
    a.documentoEncargo
  )
    throw new ArchivoInvalido422(
      'El archivo no es de este encargo o ya se usó',
    );
}

/**
 * Comprobante de un pago al proveedor (CA-5.1): `encargo-pago-proveedor` de
 * ese encargo, subido por quien registra y sin usar; si no, 422.
 */
export async function exigirComprobantePago(
  tx: Tx,
  encargoId: string,
  archivoId: string,
  u: UsuarioActual,
) {
  // T019 (R2): el mismo comprobante en dos pagos en paralelo se serializa; el
  // segundo lo ve usado (422) y no choca con el UNIQUE del comprobante.
  await tx.$executeRaw`SELECT 1 FROM archivos WHERE id = ${archivoId}::uuid FOR UPDATE`;
  const a = await tx.archivo.findUnique({
    where: { id: archivoId },
    include: { pagoProveedorComprobante: { select: { id: true } } },
  });
  if (
    !a ||
    a.entidad !== ENTIDAD_COMPROBANTE_PROVEEDOR ||
    a.entidadId !== encargoId ||
    a.subidoPorId !== u.id ||
    a.pagoProveedorComprobante
  )
    throw new ArchivoInvalido422(
      'El comprobante no es de este encargo o ya se usó',
    );
}

/**
 * Subidas tus de encargos (plan 014 §6.2), con el id del archivo generado en
 * el cliente (Const. VI) y `entidadId` = encargo, en la carpeta del cliente:
 * - documento (plano o especificación): la Arquitecta, obra no Cancelada;
 * - comprobante del pago al proveedor: Administración, en cualquier estado.
 */
@Injectable()
export class RegistroArchivosEncargos implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registro: RegistroEntidadesArchivo,
    private readonly parametros: ParametrosEncargos,
    private readonly acceso: AccesoEncargos,
  ) {}

  onModuleInit(): void {
    const comun = {
      requiere: { recurso: 'encargos-terceros', accion: 'EDITAR' } as const,
      tamanoMaximo: this.parametros.archivoMaxBytes,
      idDelCliente: true,
      tipos: TIPOS,
      normalizar,
      carpeta: (encargoId: string) => this.carpeta(encargoId),
    };
    this.registro.registrar({
      ...comun,
      entidad: ENTIDAD_DOCUMENTO,
      autorizar: (u, encargoId) => this.autorizarDocumento(u, encargoId),
    });
    this.registro.registrar({
      ...comun,
      entidad: ENTIDAD_COMPROBANTE_PROVEEDOR,
      autorizar: (u, encargoId) => this.autorizarComprobante(u, encargoId),
    });
  }

  /** `cliente-<clienteId>` de la obra del encargo. */
  private async carpeta(encargoId: string) {
    const e = esUuid(encargoId)
      ? await this.prisma.encargo.findUnique({
          where: { id: encargoId },
          select: { obra: { select: { clienteId: true } } },
        })
      : null;
    if (!e) throw new ErrorNegocio('NO_ENCONTRADO');
    return carpetaDeCliente(e.obra.clienteId);
  }

  private async autorizarDocumento(u: UsuarioActual, encargoId: string) {
    exigirArquitecta(u);
    const { obra } = await this.acceso.encargoConObra(u, encargoId);
    if (!admiteDocumentos(obra.estado))
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'Con la obra cancelada no se suben documentos',
      );
  }

  private async autorizarComprobante(u: UsuarioActual, encargoId: string) {
    exigirAdministracion(u);
    await this.acceso.encargoConObra(u, encargoId);
  }
}
