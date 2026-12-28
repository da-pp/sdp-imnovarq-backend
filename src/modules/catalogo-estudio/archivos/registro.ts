import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Archivo } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { carpetaDeCliente } from '../../archivos/archivos.service.js';
import { sinMetadatos } from '../../archivos/imagenes.js';
import { RegistroEntidadesArchivo } from '../../archivos/registro.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  AccesoCatalogoEstudio,
  esCliente,
  esUuid,
  exigirArquitecta,
  exigirObraConMovimiento,
  type Tx,
} from '../acceso.js';
import { ParametrosCatalogoEstudio } from '../parametros.js';

export const ENTIDAD_FOTO_PRODUCTO = 'catalogo-producto-foto';
export const ENTIDAD_COMPROBANTE_VENTA = 'catalogo-venta-comprobante';
export const ENTIDAD_RECIBO_VENTA = 'catalogo-venta-recibo';

/** H17: las fotos de productos no son de ningún cliente. */
export const CARPETA_CATALOGO_ESTUDIO = 'catalogo-estudio';
/** H17: hasta 8 fotos por producto. */
export const MAX_FOTOS_PRODUCTO = 8;

/**
 * ARCHIVO_INVALIDO responde 400 en el catálogo de errores (004: archivo que
 * no es imagen ni PDF), pero el plan 013 (§6.2) y sus e2e piden 422 para un
 * archivo bien formado que no se puede usar (fotos de más, ajenas o usadas).
 * Mismo código, status 422: el filtro de problemas toma `getStatus()`.
 */
export class ArchivoInvalido422 extends ErrorNegocio {
  constructor(detalle?: string) {
    super('ARCHIVO_INVALIDO', detalle);
  }

  override getStatus(): number {
    return 422;
  }
}

const fotosCompletas = () =>
  new ArchivoInvalido422(`El producto ya tiene ${MAX_FOTOS_PRODUCTO} fotos`);

const IMAGENES = ['image/jpeg', 'image/png', 'image/webp'] as const;
const CON_PDF = [...IMAGENES, 'application/pdf'] as const;

/** Las imágenes se recomprimen sin EXIF ni ubicación; el PDF queda como llegó. */
const normalizar = (c: Buffer, mime: string) =>
  mime === 'application/pdf' ? Promise.resolve(c) : sinMetadatos(c, mime);

/**
 * Comprobante de un pago o adjunto de un pago manual (CA-4.2, H7): archivo
 * `catalogo-venta-comprobante` de esa obra, subido por quien registra y sin
 * usar por otro pago; si no, 422 COMPROBANTE_INVALIDO.
 */
export async function exigirComprobanteVenta(
  tx: Tx,
  obraId: string,
  archivoId: string,
  u: UsuarioActual,
) {
  const a = await tx.archivo.findUnique({
    where: { id: archivoId },
    include: { pagoVentaComprobante: { select: { id: true } } },
  });
  if (
    !a ||
    a.entidad !== ENTIDAD_COMPROBANTE_VENTA ||
    a.entidadId !== obraId ||
    a.subidoPorId !== u.id ||
    a.pagoVentaComprobante
  )
    throw new ErrorNegocio('COMPROBANTE_INVALIDO');
}

/**
 * Subidas tus del catálogo del estudio (plan 013 §6.2), con el id del archivo
 * generado en el cliente (Const. VI):
 * - foto de producto (`entidadId` = producto): la Arquitecta, imagen sin
 *   EXIF, en la carpeta `catalogo-estudio`; al terminar se suma al producto
 *   con el siguiente orden, hasta 8 (la novena, 422 ARCHIVO_INVALIDO);
 * - comprobante de venta (`entidadId` = obra): el titular o un contacto
 *   Completo con la obra abierta, o Administración (pago manual), en la
 *   carpeta del cliente;
 * - recibo: solo interna, para el PDF; nadie la sube por tus.
 */
@Injectable()
export class RegistroArchivosCatalogoEstudio implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registro: RegistroEntidadesArchivo,
    private readonly parametros: ParametrosCatalogoEstudio,
    private readonly acceso: AccesoCatalogoEstudio,
  ) {}

  onModuleInit(): void {
    const tamanoMaximo = this.parametros.archivoMaxBytes;
    this.registro.registrar({
      entidad: ENTIDAD_FOTO_PRODUCTO,
      requiere: { recurso: 'catalogo-estudio-ventas', accion: 'EDITAR' },
      tamanoMaximo,
      idDelCliente: true,
      tipos: IMAGENES,
      normalizar: (c, mime) => sinMetadatos(c, mime),
      carpeta: () => Promise.resolve(CARPETA_CATALOGO_ESTUDIO),
      autorizar: (u, productoId) => this.autorizarFoto(u, productoId),
      alTerminar: (a) => this.sumarFoto(a),
    });
    const delCliente = {
      tamanoMaximo,
      idDelCliente: true,
      carpeta: (obraId: string) => this.carpetaObra(obraId),
    };
    this.registro.registrar({
      ...delCliente,
      entidad: ENTIDAD_COMPROBANTE_VENTA,
      requiere: { recurso: 'comprobantes-recibos', accion: 'LEER' },
      tipos: CON_PDF,
      normalizar,
      autorizar: (u, obraId) => this.autorizarComprobante(u, obraId),
    });
    this.registro.registrar({
      ...delCliente,
      entidad: ENTIDAD_RECIBO_VENTA,
      requiere: { recurso: 'comprobantes-recibos', accion: 'APROBAR' },
      tipos: ['application/pdf'],
      autorizar: () => Promise.reject(new ErrorNegocio('SIN_PERMISO')),
    });
  }

  /** `cliente-<clienteId>` de la obra. */
  private async carpetaObra(obraId: string) {
    const o = esUuid(obraId)
      ? await this.prisma.obra.findUnique({
          where: { id: obraId },
          select: { clienteId: true },
        })
      : null;
    if (!o) throw new ErrorNegocio('NO_ENCONTRADO');
    return carpetaDeCliente(o.clienteId);
  }

  private async autorizarFoto(u: UsuarioActual, productoId: string) {
    exigirArquitecta(u);
    const existe =
      esUuid(productoId) &&
      (await this.prisma.productoCatalogo.count({
        where: { id: productoId },
      })) > 0;
    if (!existe) throw new ErrorNegocio('NO_ENCONTRADO');
    const fotos = await this.prisma.fotoProductoCatalogo.count({
      where: { productoId },
    });
    if (fotos >= MAX_FOTOS_PRODUCTO) throw fotosCompletas();
  }

  /** Con el producto bloqueado: el límite vale con subidas simultáneas. */
  private async sumarFoto(a: Archivo) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM productos_catalogo WHERE id = ${a.entidadId}::uuid FOR UPDATE`;
      const fotos = await tx.fotoProductoCatalogo.findMany({
        where: { productoId: a.entidadId },
        select: { orden: true },
      });
      if (fotos.length >= MAX_FOTOS_PRODUCTO) throw fotosCompletas();
      await tx.fotoProductoCatalogo.create({
        data: {
          productoId: a.entidadId,
          archivoId: a.id,
          orden: Math.max(0, ...fotos.map((f) => f.orden)) + 1,
        },
      });
    });
  }

  private async autorizarComprobante(u: UsuarioActual, obraId: string) {
    if (u.perfil === 'ADMINISTRACION') {
      await this.acceso.obra(u, obraId);
      return;
    }
    if (!esCliente(u)) throw new ErrorNegocio('SIN_PERMISO');
    const obra = await this.acceso.obra(u, obraId);
    await this.acceso.exigirClienteQueDecide(u, obra.clienteId);
    exigirObraConMovimiento(obra);
  }
}
