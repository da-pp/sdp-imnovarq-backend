// Spec 014 (plan §4, §6.5, §6.8): quién ve y opera los encargos. La matriz
// da LEER a la Arquitecta, Administración, el Diseñador, el cliente y el
// contratista; acá se corta al contratista (entra por su tarea) antes de
// mirar la obra, y la obra ajena es 404 con el alcance de la 005.
import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { Obra } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { AccesoObras, esCliente } from '../obras/acceso.js';
import { PermisosGuard } from '../permisos/permisos.guard.js';
import type { RolEncargo } from './dominio/estados.js';

export const esUuid = (s: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

/** Rol en el encargo por perfil (la obra ya filtró al Diseñador ajeno). */
export function rol(u: UsuarioActual): RolEncargo | null {
  switch (u.perfil) {
    case 'ARQUITECTA':
      return 'ARQ';
    case 'ADMINISTRACION':
      return 'ADM';
    case 'DISENADOR':
      return 'DIS';
    case 'CONTRATISTA':
      return 'CONT';
    default:
      return esCliente(u) ? 'CLI' : null;
  }
}

/** Lista y detalle (plan §6.5): Arquitecta, Administración, Diseñador o cliente; el resto 403. */
export function exigirLector(u: UsuarioActual): Exclude<RolEncargo, 'CONT'> {
  const r = rol(u);
  if (r === null || r === 'CONT') throw new ErrorNegocio('SIN_PERMISO');
  return r;
}

/** Proveedor, instalación y documentos (H2, H5, H11). */
export function exigirArquitecta(u: UsuarioActual) {
  if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
}

/** Pagos al proveedor (H9). */
export function exigirAdministracion(u: UsuarioActual) {
  if (u.perfil !== 'ADMINISTRACION') throw new ErrorNegocio('SIN_PERMISO');
}

/** Entrega y recepción (H6): Arquitecta o Administración. */
export function exigirOperador(u: UsuarioActual) {
  if (u.perfil !== 'ARQUITECTA' && u.perfil !== 'ADMINISTRACION')
    throw new ErrorNegocio('SIN_PERMISO');
}

@Injectable()
export class AccesoEncargos {
  constructor(
    private readonly prisma: PrismaService,
    private readonly obras: AccesoObras,
    private readonly permisos: PermisosGuard,
  ) {}

  /** La obra con el alcance de la 005: ajena (o inexistente) es 404. */
  obra(u: UsuarioActual, obraId: string): Promise<Obra> {
    if (!esUuid(obraId)) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.obras.obra(u, obraId);
  }

  /** El encargo con su obra; el rol va antes que la obra (contratista y Sis 403). */
  async encargoConObra(u: UsuarioActual, encargoId: string) {
    exigirLector(u);
    const e = esUuid(encargoId)
      ? await this.prisma.encargo.findUnique({
          where: { id: encargoId },
          select: { id: true, obraId: true },
        })
      : null;
    if (!e) throw new ErrorNegocio('NO_ENCONTRADO');
    const obra = await this.obra(u, e.obraId);
    return { encargoId: e.id, obra };
  }

  /** `puedo` sale de la matriz (Const. II): EDITAR de encargos (N-070) y marcar hitos (004). */
  async permisosDe(u: UsuarioActual) {
    const [editar, marcarHito] = await Promise.all([
      this.permisos.permite(u, {
        recurso: 'encargos-terceros',
        accion: 'EDITAR',
      }),
      this.permisos.permite(u, {
        recurso: 'comprobantes-recibos',
        accion: 'APROBAR',
      }),
    ]);
    return { editar, marcarHito };
  }
}
