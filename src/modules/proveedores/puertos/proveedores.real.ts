import { Injectable } from '@nestjs/common';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import type { EstadoProveedor } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { DatosProveedor, ProveedoresPort } from './proveedores.js';

/** PROVEEDORES sobre la tabla `proveedores` (plan 014 §6.6). */
@Injectable()
export class ProveedoresReal implements ProveedoresPort {
  constructor(private readonly prisma: PrismaService) {}

  async exigirActivo(tx: Prisma.TransactionClient, id: string) {
    const [p] = await tx.$queryRaw<
      { id: string; nombre: string; estado: EstadoProveedor }[]
    >`SELECT id::text, nombre, estado::text AS estado FROM proveedores
      WHERE id = ${id}::uuid FOR SHARE`;
    if (!p) throw new ErrorNegocio('NO_ENCONTRADO', 'No existe ese proveedor');
    if (p.estado !== 'ACTIVO') throw new ErrorNegocio('PROVEEDOR_INACTIVO');
    return { id: p.id, nombre: p.nombre };
  }

  async nombres(ids: string[]): Promise<Map<string, DatosProveedor>> {
    const unicos = [...new Set(ids)];
    if (!unicos.length) return new Map();
    const ps = await this.prisma.proveedor.findMany({
      where: { id: { in: unicos } },
      select: { id: true, nombre: true, cuit: true, estado: true },
    });
    return new Map(
      ps.map((p) => [
        p.id,
        { nombre: p.nombre, cuit: p.cuit, estado: p.estado },
      ]),
    );
  }
}
