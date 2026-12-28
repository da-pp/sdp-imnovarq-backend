import { Injectable } from '@nestjs/common';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoIncidencias, exigirCliente } from '../acceso.js';
import { obraAdmiteApertura } from '../dominio/reglas.js';
import { alcanceLista } from '../dominio/visibilidad.js';
import type { NuevoReclamo } from '../esquemas.js';
import { ENTIDAD_FOTO_RECLAMO } from '../fotos.js';
import {
  IncidenciasService,
  whereAlcance,
} from '../incidencias/incidencias.service.js';
import { INCLUDE_CLIENTE, vistaCliente } from '../vistas.js';

/**
 * Reclamos del cliente y sus contactos (H1, plan §6.3): alta de un
 * `RECLAMO_CLIENTE` Media (CA-1.3, CA-1.5) y lecturas con la vista reducida
 * (CA-6.5) de los reclamos de su lado y las incidencias visibles (CA-6.1 a
 * CA-6.3, H10).
 */
@Injectable()
export class ReclamosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoIncidencias,
    private readonly incidencias: IncidenciasService,
  ) {}

  private async vista(id: string) {
    return vistaCliente(
      await this.prisma.incidencia.findUniqueOrThrow({
        where: { id },
        include: INCLUDE_CLIENTE,
      }),
    );
  }

  /** GET /obras/:obraId/reclamos. */
  async deObra(u: UsuarioActual, obraId: string) {
    exigirCliente(u);
    const obra = await this.acceso.obra(u, obraId);
    const filas = await this.prisma.incidencia.findMany({
      where: { obraId, ...whereAlcance(alcanceLista(u)!) },
      include: INCLUDE_CLIENTE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return {
      obra: { id: obra.id, nombre: obra.nombre, estado: obra.estado },
      puedo: {
        abrir:
          obraAdmiteApertura(obra.estado) &&
          (await this.acceso.puedeReclamar(u)),
      },
      reclamos: filas.map(vistaCliente),
    };
  }

  /** POST /obras/:obraId/reclamos: titular o contacto Completo (la matriz corta al Solo lectura). */
  async abrir(
    u: UsuarioActual,
    obraId: string,
    d: NuevoReclamo,
    contexto?: ContextoPeticion,
  ) {
    exigirCliente(u);
    const obra = await this.acceso.obra(u, obraId);
    return this.incidencias.alta(
      u,
      obra,
      {
        ...d,
        tipo: 'RECLAMO_CLIENTE',
        criticidad: 'MEDIA',
        deCliente: true,
        entidad: ENTIDAD_FOTO_RECLAMO,
      },
      (id) => this.vista(id),
      contexto,
    );
  }

  /** GET /reclamos/:id: si no es de su lado ni visible, 404. */
  async detalle(u: UsuarioActual, id: string) {
    await this.acceso.reclamo(u, id);
    return this.vista(id);
  }

  /** GET /reclamos/:id/fotos/:fotoId: apertura y resolución (CA-6.5). */
  async foto(u: UsuarioActual, id: string, fotoId: string, miniatura: boolean) {
    await this.acceso.reclamo(u, id);
    return this.incidencias.abrirFoto(id, fotoId, miniatura);
  }
}
