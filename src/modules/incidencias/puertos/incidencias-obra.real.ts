import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { IncidenciasObraPort } from '../../obras/puertos/puertos.js';

/** 015 CA-2.3 y H14: el contador del tablero de la Arquitecta (005 CA-8.4). */
@Injectable()
export class IncidenciasObraReal implements IncidenciasObraPort {
  constructor(private readonly prisma: PrismaService) {}

  abiertas(): Promise<number> {
    return this.prisma.incidencia.count({
      where: { estado: { not: 'CERRADA' } },
    });
  }
}
