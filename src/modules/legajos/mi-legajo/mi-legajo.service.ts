import { Injectable } from '@nestjs/common';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoLegajos } from '../acceso.js';
import type { EdicionMiLegajo } from '../esquemas.js';
import { LegajosService } from '../legajos/legajos.service.js';
import { bloquearLegajo } from '../transiciones.js';

/** Mi legajo (CA-4.1, CA-1.4): el contratista y el diseñador leen el suyo. */
@Injectable()
export class MiLegajoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditoria: AuditoriaService,
    private readonly acceso: AccesoLegajos,
    private readonly legajos: LegajosService,
  ) {}

  /** Completo, sensibles incluidos; sin calificación (CA-5.2). */
  async obtener(u: UsuarioActual) {
    const l = await this.acceso.propio(u);
    return this.legajos.completo(l.id);
  }

  /**
   * CA-4.1, H2: el contratista edita acá el nombre de fantasía; el teléfono
   * con `PATCH /yo` y el CBU con un pedido de cambio.
   */
  async editar(
    u: UsuarioActual,
    c: EdicionMiLegajo,
    contexto?: ContextoPeticion,
  ) {
    if (u.perfil !== 'CONTRATISTA') throw new ErrorNegocio('SIN_PERMISO');
    const propio = await this.acceso.propio(u);
    await this.prisma.$transaction(async (tx) => {
      const l = await bloquearLegajo(tx, propio.id, c.version);
      if (l.nombreFantasia === c.nombreFantasia) return;
      await tx.legajo.update({
        where: { id: l.id },
        data: { nombreFantasia: c.nombreFantasia, version: { increment: 1 } },
      });
      await this.auditoria.registrar(
        {
          accion: 'LEGAJO_EDITADO',
          usuarioId: u.id,
          contexto,
          entidad: 'legajo',
          entidadId: l.id,
          detalle: { campos: ['nombreFantasia'] },
        },
        tx,
      );
    });
    return this.legajos.completo(propio.id);
  }
}
