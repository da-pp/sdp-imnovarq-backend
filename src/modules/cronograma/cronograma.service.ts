import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import { PrismaService } from '../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../auth/sesion-actual.js';
import { AccesoObras } from '../obras/acceso.js';
import { CambiosCronograma, calcular } from './cambios/cambios.service.js';
import type { LoteDeCambios } from './cambios/esquemas.js';
import { LectorCronograma } from './cambios/estado.js';
import { VistaGantt } from './vistas/gantt.js';

/** Fachada del Gantt de la Arquitecta (RF-6). */
@Injectable()
export class CronogramaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoObras,
    private readonly cambios: CambiosCronograma,
    private readonly lector: LectorCronograma,
    private readonly gantt: VistaGantt,
  ) {}

  async ver(u: UsuarioActual, obraId: string) {
    await this.acceso.obra(u, obraId);
    if (u.perfil !== 'ARQUITECTA') throw new ErrorNegocio('SIN_PERMISO');
    return this.prisma.$transaction(async (tx) => {
      if (!(await tx.cronograma.findUnique({ where: { obraId } })))
        throw new ErrorNegocio(
          'NO_ENCONTRADO',
          'La obra todavía no tiene cronograma',
        );
      return this.gantt.armar(
        tx,
        calcular(await this.lector.leer(tx, obraId, this.cambios.hoy())),
      );
    });
  }

  cambiar(u: UsuarioActual, obraId: string, lote: LoteDeCambios) {
    return this.cambios.aplicar(u, obraId, lote, (tx, c) =>
      this.gantt.armar(tx, c),
    );
  }
}
