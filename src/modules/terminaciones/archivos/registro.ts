import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ArchivoInvalido422 } from '../../../common/errores/archivo-invalido-422.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { carpetaDeCliente } from '../../archivos/archivos.service.js';
import { sinMetadatos } from '../../archivos/imagenes.js';
import { RegistroEntidadesArchivo } from '../../archivos/registro.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  AccesoTerminaciones,
  esUuid,
  exigirArquitecta,
  type Tx,
} from '../acceso.js';
import { ParametrosTerminaciones } from '../parametros.js';
import { exigirObraConMovimiento } from '../transiciones.js';

export const ENTIDAD_FOTO_OPCION = 'terminaciones-opcion-foto';

const IMAGENES = ['image/jpeg', 'image/png', 'image/webp'] as const;

/**
 * Foto de una opción libre (CA-1.1, plan §6.2): archivo
 * `terminaciones-opcion-foto` de esa obra, subido por quien crea la
 * selección y sin usar por otra opción; si no, 422 ARCHIVO_INVALIDO.
 */
export async function exigirFotoOpcion(
  tx: Tx,
  obraId: string,
  archivoId: string,
  u: UsuarioActual,
) {
  const a = await tx.archivo.findUnique({
    where: { id: archivoId },
    include: { opcionSeleccionFoto: { select: { id: true } } },
  });
  if (
    !a ||
    a.entidad !== ENTIDAD_FOTO_OPCION ||
    a.entidadId !== obraId ||
    a.subidoPorId !== u.id ||
    a.opcionSeleccionFoto
  )
    throw new ArchivoInvalido422('La foto no es de esta obra o ya se usó');
}

/**
 * Subida tus de la foto de una opción libre (plan 013 §6.2), con el id del
 * archivo generado en el cliente (Const. VI): la Arquitecta, con la obra
 * Pendiente de inicio, En curso o Suspendida; imagen sin EXIF en la carpeta
 * del cliente. Se referencia al crear la selección.
 */
@Injectable()
export class RegistroArchivosTerminaciones implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registro: RegistroEntidadesArchivo,
    private readonly parametros: ParametrosTerminaciones,
    private readonly acceso: AccesoTerminaciones,
  ) {}

  onModuleInit(): void {
    this.registro.registrar({
      entidad: ENTIDAD_FOTO_OPCION,
      requiere: { recurso: 'catalogo-estudio-ventas', accion: 'EDITAR' },
      tamanoMaximo: this.parametros.archivoMaxBytes,
      idDelCliente: true,
      tipos: IMAGENES,
      normalizar: (c, mime) => sinMetadatos(c, mime),
      carpeta: (obraId) => this.carpetaObra(obraId),
      autorizar: (u, obraId) => this.autorizarFoto(u, obraId),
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

  private async autorizarFoto(u: UsuarioActual, obraId: string) {
    exigirArquitecta(u);
    exigirObraConMovimiento(await this.acceso.obra(u, obraId));
  }
}
