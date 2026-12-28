import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { carpetaDeCliente } from '../../archivos/archivos.service.js';
import { sinMetadatos } from '../../archivos/imagenes.js';
import { RegistroEntidadesArchivo } from '../../archivos/registro.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { esCliente } from '../../obras/acceso.js';
import { AccesoIncidencias } from '../acceso.js';
import { obraAdmiteApertura, obraAdmiteGestion } from '../dominio/reglas.js';
import { ENTIDAD_FOTO, ENTIDAD_FOTO_RECLAMO } from '../fotos.js';
import { ParametrosIncidencias } from '../parametros.js';

const TIPOS = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Fotos sin usar por usuario y obra (plan §6.2). */
const PENDIENTES_MAX = 20;

const esUuid = (s: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

/**
 * Subidas tus de incidencias (plan 015 §6.2, H3), con el id del archivo
 * generado en el cliente (Const. VI) y `entidadId` = obra, recomprimidas sin
 * EXIF ni ubicación (como la 007), en la carpeta del cliente de la obra:
 * - `incidencia-foto`: la Arquitecta, un contratista de la obra o
 *   Administración con una incidencia En gestión asignada en la obra, con la
 *   obra en cualquier estado salvo Cerrada (H9). Al contratista con una
 *   asignada En gestión le alcanza eso, aunque no tenga alcance en la obra
 *   (T016 R1);
 * - `reclamo-foto`: el titular o un contacto Completo, con la obra en un
 *   estado de apertura (regla 5).
 */
@Injectable()
export class RegistroArchivosIncidencias implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registro: RegistroEntidadesArchivo,
    private readonly parametros: ParametrosIncidencias,
    private readonly acceso: AccesoIncidencias,
  ) {}

  onModuleInit(): void {
    const comun = {
      tamanoMaximo: this.parametros.fotoMaxBytes,
      idDelCliente: true,
      tipos: TIPOS,
      normalizar: (c: Buffer, mime: string) => sinMetadatos(c, mime),
      carpeta: (obraId: string) => this.carpeta(obraId),
    };
    this.registro.registrar({
      ...comun,
      entidad: ENTIDAD_FOTO,
      requiere: { recurso: 'incidencias-internas', accion: 'EDITAR' },
      autorizar: (u, obraId) => this.autorizarIncidencia(u, obraId),
    });
    this.registro.registrar({
      ...comun,
      entidad: ENTIDAD_FOTO_RECLAMO,
      requiere: { recurso: 'reclamos-cliente', accion: 'EDITAR' },
      autorizar: (u, obraId) => this.autorizarReclamo(u, obraId),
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

  private async obra(u: UsuarioActual, obraId: string) {
    if (!esUuid(obraId)) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.acceso.obra(u, obraId);
  }

  private async limitePendientes(
    u: UsuarioActual,
    obraId: string,
    entidad: string,
  ) {
    const pendientes = await this.prisma.archivo.count({
      where: {
        entidad,
        entidadId: obraId,
        subidoPorId: u.id,
        fotoIncidencia: null,
      },
    });
    if (pendientes >= PENDIENTES_MAX)
      throw new ErrorNegocio(
        'VALIDACION',
        `Hasta ${PENDIENTES_MAX} fotos sin usar por obra`,
      );
  }

  private async autorizarIncidencia(u: UsuarioActual, obraId: string) {
    if (
      u.perfil !== 'ARQUITECTA' &&
      u.perfil !== 'CONTRATISTA' &&
      u.perfil !== 'ADMINISTRACION'
    )
      throw new ErrorNegocio('SIN_PERMISO');
    if (!esUuid(obraId)) throw new ErrorNegocio('NO_ENCONTRADO');
    const asignadas = () =>
      this.prisma.incidencia.count({
        where: { obraId, responsableId: u.id, estado: 'EN_GESTION' },
      });
    let obra;
    if (u.perfil === 'CONTRATISTA' && (await asignadas()) > 0)
      // T016 R1: el responsable resuelve aunque no tenga alcance en la obra.
      obra = await this.prisma.obra.findUniqueOrThrow({
        where: { id: obraId },
      });
    else obra = await this.obra(u, obraId);
    // H2 y H18: Administración solo sube para resolver las suyas.
    if (u.perfil === 'ADMINISTRACION' && (await asignadas()) === 0)
      throw new ErrorNegocio('SIN_PERMISO');
    if (!obraAdmiteGestion(obra.estado))
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'Con la obra cerrada no se suben fotos',
      );
    await this.limitePendientes(u, obraId, ENTIDAD_FOTO);
  }

  private async autorizarReclamo(u: UsuarioActual, obraId: string) {
    if (!esCliente(u)) throw new ErrorNegocio('SIN_PERMISO');
    const obra = await this.obra(u, obraId);
    if (!obraAdmiteApertura(obra.estado))
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'La obra no admite reclamos en su estado',
      );
    await this.limitePendientes(u, obraId, ENTIDAD_FOTO_RECLAMO);
  }
}
