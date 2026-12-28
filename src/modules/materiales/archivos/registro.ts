import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Archivo } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { sinMetadatos } from '../../archivos/imagenes.js';
import { RegistroEntidadesArchivo } from '../../archivos/registro.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoMateriales, exigirObraAbierta } from '../acceso.js';
import { ParametrosMateriales } from '../parametros.js';

export const ENTIDAD_FOTO_ENTREGA = 'entrega-foto';
export const ENTIDAD_COMPROBANTE = 'compra-comprobante';
export const ENTIDAD_FACTURA_DIRECTA = 'compra-directa-factura';

const IMAGENES = ['image/jpeg', 'image/png', 'image/webp'] as const;
const CON_PDF = [...IMAGENES, 'application/pdf'] as const;
const esUuid = (v: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** Las imágenes se recomprimen sin EXIF ni ubicación; el PDF queda como llegó. */
const normalizar = (c: Buffer, mime: string) =>
  mime === 'application/pdf' ? Promise.resolve(c) : sinMetadatos(c, mime);

/**
 * Subidas tus de la 009 (plan §6), con el id del archivo generado en el
 * cliente (Const. VI): fotos de la recepción (CA-4.1), comprobante de la
 * compra (CA-3.6) y factura de la compra directa del cliente (CA-7.1).
 */
@Injectable()
export class RegistroArchivosMateriales implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registro: RegistroEntidadesArchivo,
    private readonly parametros: ParametrosMateriales,
    private readonly acceso: AccesoMateriales,
  ) {}

  onModuleInit(): void {
    const tamanoMaximo = this.parametros.archivoMaxBytes;
    this.registro.registrar({
      entidad: ENTIDAD_FOTO_ENTREGA,
      requiere: { recurso: 'entregas', accion: 'EDITAR' },
      tamanoMaximo,
      idDelCliente: true,
      tipos: IMAGENES,
      autorizar: (u, entregaId) => this.autorizarFoto(u, entregaId),
      normalizar,
      alTerminar: (a) => this.alTerminarFoto(a),
    });
    this.registro.registrar({
      entidad: ENTIDAD_COMPROBANTE,
      requiere: { recurso: 'pedidos-material', accion: 'APROBAR' },
      tamanoMaximo,
      idDelCliente: true,
      tipos: CON_PDF,
      autorizar: (u, obraId) => this.autorizarComprobante(u, obraId),
      normalizar,
    });
    this.registro.registrar({
      entidad: ENTIDAD_FACTURA_DIRECTA,
      requiere: { recurso: 'entregas', accion: 'EDITAR' },
      tamanoMaximo,
      idDelCliente: true,
      tipos: CON_PDF,
      autorizar: (u, obraId) => this.autorizarFactura(u, obraId),
      normalizar,
    });
  }

  /** Quien recibe (con usuario) o la Arquitecta, mientras la entrega esté en tránsito. */
  private async autorizarFoto(u: UsuarioActual, entregaId: string) {
    const e = esUuid(entregaId)
      ? await this.prisma.entregaMaterial.findUnique({
          where: { id: entregaId },
          include: { obra: true },
        })
      : null;
    if (!e) throw new ErrorNegocio('NO_ENCONTRADO');
    if (u.perfil !== 'ARQUITECTA' && e.receptorUsuarioId !== u.id)
      throw new ErrorNegocio('NO_ENCONTRADO');
    if (e.estado !== 'EN_TRANSITO')
      throw new ErrorNegocio('TRANSICION_INVALIDA', 'La entrega ya se recibió');
    exigirObraAbierta(e.obra);
    const subidas = await this.prisma.fotoEntrega.count({
      where: { entregaId },
    });
    if (subidas >= this.parametros.fotosPorRecepcion)
      throw new ErrorNegocio(
        'VALIDACION',
        `Hasta ${this.parametros.fotosPorRecepcion} fotos por recepción`,
      );
  }

  private async alTerminarFoto(a: Archivo) {
    await this.prisma.fotoEntrega.create({
      data: {
        entregaId: a.entidadId,
        archivoId: a.id,
        subidaPor: a.subidoPorId,
      },
    });
  }

  private async autorizarComprobante(u: UsuarioActual, obraId: string) {
    if (!esUuid(obraId)) throw new ErrorNegocio('NO_ENCONTRADO');
    exigirObraAbierta(await this.acceso.obraDeArquitecta(u, obraId));
  }

  /** El cliente o su contacto Completo (la matriz recorta al de Solo lectura). */
  private async autorizarFactura(u: UsuarioActual, obraId: string) {
    if (!esUuid(obraId)) throw new ErrorNegocio('NO_ENCONTRADO');
    if (u.perfil !== 'CLIENTE' && u.perfil !== 'CONTACTO')
      throw new ErrorNegocio('SIN_PERMISO');
    exigirObraAbierta(await this.acceso.obra(u, obraId));
  }
}
