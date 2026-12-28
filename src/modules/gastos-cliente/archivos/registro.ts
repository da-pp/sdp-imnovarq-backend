import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { carpetaDeCliente } from '../../archivos/archivos.service.js';
import { sinMetadatos } from '../../archivos/imagenes.js';
import { RegistroEntidadesArchivo } from '../../archivos/registro.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  AccesoGastosCliente,
  esCliente,
  esUuid,
  exigirArquitecta,
  type Tx,
} from '../acceso.js';
import { ParametrosGastosCliente } from '../parametros.js';
import { exigirObraConMovimiento } from '../transiciones.js';

export const ENTIDAD_TICKET = 'gastos-cliente-ticket';
export const ENTIDAD_COMPROBANTE = 'gastos-cliente-comprobante';
export const ENTIDAD_RECIBO = 'gastos-cliente-recibo';

const TIPOS = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

/** Las imágenes se recomprimen sin EXIF ni ubicación; el PDF queda como llegó (H12). */
const normalizar = (c: Buffer, mime: string) =>
  mime === 'application/pdf' ? Promise.resolve(c) : sinMetadatos(c, mime);

/**
 * Ticket de un gasto (CA-2.1): archivo `gastos-cliente-ticket` de esa obra,
 * subido por quien carga y sin usar; si no, 422 COMPROBANTE_INVALIDO.
 */
export async function exigirTicket(
  tx: Tx,
  obraId: string,
  archivoId: string,
  u: UsuarioActual,
) {
  const a = await tx.archivo.findUnique({
    where: { id: archivoId },
    include: { gastoCliente: { select: { id: true } } },
  });
  if (
    !a ||
    a.entidad !== ENTIDAD_TICKET ||
    a.entidadId !== obraId ||
    a.subidoPorId !== u.id ||
    a.gastoCliente
  )
    throw new ErrorNegocio('COMPROBANTE_INVALIDO');
}

/**
 * Comprobante de un pago, depósito, pago manual o devolución (CA-4.3, H8,
 * H13): archivo `gastos-cliente-comprobante` de esa obra, subido por quien
 * registra y que no usa ningún otro movimiento; si no, 422 COMPROBANTE_INVALIDO.
 */
export async function exigirComprobante(
  tx: Tx,
  obraId: string,
  archivoId: string,
  u: UsuarioActual,
) {
  const a = await tx.archivo.findUnique({
    where: { id: archivoId },
    include: { movimientoCuentaCliente: { select: { id: true } } },
  });
  if (
    !a ||
    a.entidad !== ENTIDAD_COMPROBANTE ||
    a.entidadId !== obraId ||
    a.subidoPorId !== u.id ||
    a.movimientoCuentaCliente
  )
    throw new ErrorNegocio('COMPROBANTE_INVALIDO');
}

/**
 * Subidas tus de la cuenta del cliente (plan 012 §6.2), con el id del archivo
 * generado en el cliente (Const. VI) y `entidadId` = obra. Todo va en la
 * carpeta del cliente de la obra, la carpeta "Gastos del cliente" de
 * permisos.md §2 (H12):
 * - ticket: la Arquitecta, con la obra en un estado con movimiento (H11);
 * - comprobante: el titular o un contacto Completo de la obra abierta, o
 *   Administración en cualquier estado (pago manual y devolución);
 * - recibo: solo interna, para el PDF; nadie la sube por tus.
 */
@Injectable()
export class RegistroArchivosGastosCliente implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registro: RegistroEntidadesArchivo,
    private readonly parametros: ParametrosGastosCliente,
    private readonly acceso: AccesoGastosCliente,
  ) {}

  onModuleInit(): void {
    const comun = {
      tamanoMaximo: this.parametros.archivoMaxBytes,
      idDelCliente: true,
      tipos: TIPOS,
      normalizar,
      carpeta: (obraId: string) => this.carpeta(obraId),
    };
    this.registro.registrar({
      ...comun,
      entidad: ENTIDAD_TICKET,
      requiere: { recurso: 'gastos-cliente', accion: 'EDITAR' },
      autorizar: (u, obraId) => this.autorizarTicket(u, obraId),
    });
    this.registro.registrar({
      ...comun,
      entidad: ENTIDAD_COMPROBANTE,
      requiere: { recurso: 'comprobantes-recibos', accion: 'LEER' },
      autorizar: (u, obraId) => this.autorizarComprobante(u, obraId),
    });
    this.registro.registrar({
      ...comun,
      entidad: ENTIDAD_RECIBO,
      tipos: ['application/pdf'],
      normalizar: undefined,
      requiere: { recurso: 'gastos-cliente', accion: 'EDITAR' },
      autorizar: () => Promise.reject(new ErrorNegocio('SIN_PERMISO')),
    });
  }

  /** `cliente-<clienteId>` de la obra. */
  private async carpeta(obraId: string) {
    const o = esUuid(obraId)
      ? await this.prisma.obra.findUnique({
          where: { id: obraId },
          select: { clienteId: true },
        })
      : null;
    if (!o) throw new ErrorNegocio('NO_ENCONTRADO');
    return carpetaDeCliente(o.clienteId);
  }

  private async autorizarTicket(u: UsuarioActual, obraId: string) {
    exigirArquitecta(u);
    exigirObraConMovimiento(await this.acceso.obraConCuentas(u, obraId));
  }

  private async autorizarComprobante(u: UsuarioActual, obraId: string) {
    if (u.perfil === 'ADMINISTRACION') {
      await this.acceso.obraConCuentas(u, obraId);
      return;
    }
    if (!esCliente(u)) throw new ErrorNegocio('SIN_PERMISO');
    const obra = await this.acceso.obraConCuentas(u, obraId);
    await this.acceso.exigirClienteQueDecide(u, obra.clienteId);
    exigirObraConMovimiento(obra);
  }
}
