import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  VENTAS_CATALOGO,
  type VentasCatalogoPort,
} from '../../catalogo-estudio/puertos/ventas-catalogo.js';
import { aDia, aDiaONull } from '../../cronograma/dias.js';
import { AccesoTerminaciones, exigirArquitecta } from '../acceso.js';
import { consolidar } from '../dominio/lista.js';

/**
 * Lista de compras de la obra (RF-6, CA-6.1, regla 5, N-061): vista
 * calculada, solo para la Arquitecta (H8: incluye pedidos de contratistas).
 * Lee en solo lectura los pedidos y las compras directas de la 009 (sin tocar
 * su API ni su `listaCompras`) y suma las elecciones con su venta del catálogo
 * (por VENTAS_CATALOGO).
 */
@Injectable()
export class ListaComprasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly acceso: AccesoTerminaciones,
    @Inject(VENTAS_CATALOGO) private readonly ventas: VentasCatalogoPort,
  ) {}

  async lista(u: UsuarioActual, obraId: string) {
    exigirArquitecta(u);
    await this.acceso.obra(u, obraId);
    const [pedidos, elegidas, directas] = await Promise.all([
      this.prisma.pedidoMaterialTarea.findMany({
        where: {
          obraId,
          estado: { in: ['APROBADO', 'COMPRADO', 'ENTREGADO'] },
        },
        select: {
          id: true,
          material: true,
          cantidad: true,
          unidad: true,
          estado: true,
          fechaNecesaria: true,
        },
      }),
      this.prisma.seleccion.findMany({
        where: { obraId, estado: 'ELEGIDA' },
        select: {
          id: true,
          titulo: true,
          fechaLimite: true,
          estadoCompra: true,
          viaCompra: true,
          ventaId: true,
          opcionElegida: { select: { titulo: true } },
        },
      }),
      this.prisma.entregaMaterial.findMany({
        where: { obraId, tipo: 'DIRECTA' },
        select: {
          id: true,
          descripcion: true,
          proveedor: true,
          estado: true,
          fecha: true,
        },
      }),
    ]);
    const ventas = await this.ventas.resumen(
      elegidas.map((s) => s.ventaId).filter((v) => v !== null),
    );
    return consolidar({
      pedidos: pedidos.map((p) => ({
        id: p.id,
        descripcion: p.material,
        detalle: [p.cantidad.toString(), p.unidad].filter(Boolean).join(' '),
        estado: p.estado,
        fecha: aDia(p.fechaNecesaria),
      })),
      elecciones: elegidas.map((s) => {
        const v = s.ventaId ? ventas.get(s.ventaId) : undefined;
        return {
          seleccionId: s.id,
          descripcion: s.titulo,
          detalle: s.opcionElegida?.titulo ?? null,
          estadoCompra: s.estadoCompra ?? 'POR_COMPRAR',
          via: s.viaCompra,
          fecha: aDia(s.fechaLimite),
          venta:
            v && s.ventaId
              ? { id: s.ventaId, total: v.total, estado: v.estado }
              : null,
        };
      }),
      directas: directas.map((e) => ({
        id: e.id,
        descripcion: e.descripcion ?? 'Compra directa',
        detalle: e.proveedor,
        estado: e.estado,
        fecha: aDiaONull(e.fecha),
      })),
    });
  }
}
