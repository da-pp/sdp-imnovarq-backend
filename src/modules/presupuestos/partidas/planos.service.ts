import { Injectable } from '@nestjs/common';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import { actor, type UsuarioActual } from '../../auth/sesion-actual.js';
import { tomarBorrador } from '../carga.js';
import { VistasService } from '../vistas/vistas.service.js';

/**
 * Plano de referencia de la partida (spec 014, N-072, plan §6.3): se descarga
 * con el alcance del GET del presupuesto o por el link público, y se quita en
 * Borrador. Se sube por tus (`archivos/registro.ts`, `partida-plano`).
 */
@Injectable()
export class PlanosPartidaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly archivos: ArchivosService,
    private readonly auditoria: AuditoriaService,
    private readonly vistas: VistasService,
  ) {}

  /** El archivo del plano de esa partida del presupuesto; si no tiene, 404. */
  async abrir(presupuestoId: string, partidaId: string) {
    const q = await this.prisma.partida.findFirst({
      where: { id: partidaId, presupuestoId },
      select: { planoKey: true },
    });
    if (!q?.planoKey) throw new ErrorNegocio('NO_ENCONTRADO');
    const a = await this.prisma.archivo.findUnique({
      where: { storageKey: q.planoKey },
      select: { id: true },
    });
    if (!a) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.archivos.abrir(a.id);
  }

  /** GET …/partidas/:partidaId/plano con el alcance del GET del presupuesto. */
  async descargar(u: UsuarioActual, presupuestoId: string, partidaId: string) {
    await this.vistas.exigirVisible(presupuestoId, u);
    return this.abrir(presupuestoId, partidaId);
  }

  /** En Borrador: deja la partida sin plano; el archivo queda (otras versiones lo comparten). */
  async quitar(
    u: UsuarioActual,
    presupuestoId: string,
    partidaId: string,
    contexto?: ContextoPeticion,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tomarBorrador(tx, presupuestoId);
      const q = await tx.partida.findFirst({
        where: { id: partidaId, presupuestoId },
        select: { planoKey: true },
      });
      if (!q?.planoKey) throw new ErrorNegocio('NO_ENCONTRADO');
      await tx.partida.update({
        where: { id: partidaId },
        data: { planoKey: null },
      });
      await this.auditoria.registrar(
        {
          accion: 'PARTIDA_PLANO_QUITADO',
          usuarioId: actor(u),
          contexto,
          entidad: 'partida',
          entidadId: partidaId,
          detalle: { presupuestoId, planoKey: q.planoKey },
        },
        tx,
      );
    });
  }
}
