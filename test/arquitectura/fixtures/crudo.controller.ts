// Fixture de la regla de serializadores (T037): un controlador que hace todo
// lo que la regla prohíbe. No se registra en ningún módulo.
import { Controller, Get } from '@nestjs/common';
import type { PrismaService } from '../../../src/infraestructura/prisma.service.js';

@Controller('crudo')
export class CrudoController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('entidad')
  entidad() {
    return this.prisma.presupuesto.findFirst();
  }

  @Get('anidada')
  async anidada() {
    const items = await this.prisma.itemPresupuesto.findMany();
    return { total: 1, items };
  }

  @Get('decimal')
  async decimal() {
    const p = await this.prisma.presupuesto.findFirstOrThrow();
    return { codigo: 'x', total: p.pctImprevistos };
  }

  @Get('serializado')
  async serializado() {
    const p = await this.prisma.presupuesto.findFirstOrThrow();
    return {
      id: p.id,
      codigo: `${p.numero}`,
      pct: p.pctImprevistos.toFixed(2),
    };
  }
}
