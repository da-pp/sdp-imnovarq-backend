import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoCatalogoEstudio, exigirEstudio, rol } from '../acceso.js';
import type { FiltroVentas } from '../esquemas.js';
import {
  INCLUDE_VENTA,
  resumenCobradas,
  ventaClienteVista,
  ventaEstudioDetalle,
  ventaEstudioVista,
} from '../vistas.js';

const DIA_MS = 24 * 3_600_000;
/** Inicio del día en Argentina (UTC−3, sin horario de verano). */
const inicioDia = (dia: string) => new Date(`${dia}T00:00:00-03:00`);

/**
 * Ventas del catálogo (RF-4, plan §6.4): la lista para el contador
 * (Arquitecta y Administración, CA-4.3) y el detalle con la proyección del
 * rol (el cliente sin costo ni margen, regla 1). Las ventas las crea
 * terminaciones por VENTAS_CATALOGO al elegir.
 */
@Injectable()
export class VentasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoCatalogoEstudio,
  ) {}

  async listar(u: UsuarioActual, f: FiltroVentas) {
    exigirEstudio(u);
    const creada: Prisma.DateTimeFilter = {
      ...(f.desde && { gte: inicioDia(f.desde) }),
      ...(f.hasta && { lt: new Date(inicioDia(f.hasta).getTime() + DIA_MS) }),
    };
    const vs = await this.prisma.venta.findMany({
      where: {
        obraId: f.obraId,
        estado: f.estado,
        ...((f.desde || f.hasta) && { createdAt: creada }),
      },
      include: INCLUDE_VENTA,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 1000,
    });
    return { ventas: vs.map(ventaEstudioVista), resumen: resumenCobradas(vs) };
  }

  async detalle(u: UsuarioActual, ventaId: string) {
    await this.acceso.ventaConObra(u, ventaId);
    const v = await this.prisma.venta.findUniqueOrThrow({
      where: { id: ventaId },
      include: INCLUDE_VENTA,
    });
    return rol(u) === 'CLI' ? ventaClienteVista(v) : ventaEstudioDetalle(v);
  }
}
