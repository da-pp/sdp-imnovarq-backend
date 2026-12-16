import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { DisenoCerradoPort } from '../../obras/puertos/puertos.js';

/**
 * 005 CA-5.1: el diseño está aprobado cuando la 008 lo cerró (todos los
 * ambientes aprobados o "Sin diseño"). Ya no se simula.
 */
@Injectable()
export class DisenoCerradoReal implements DisenoCerradoPort {
  constructor(private readonly prisma: PrismaService) {}

  async aprobado(obraId: string): Promise<boolean> {
    const o = await this.prisma.obra.findUnique({
      where: { id: obraId },
      select: { disenoCerradoEn: true },
    });
    return o?.disenoCerradoEn != null;
  }
}
