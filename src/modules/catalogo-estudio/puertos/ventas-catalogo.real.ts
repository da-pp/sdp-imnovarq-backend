import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { EstadoProducto } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { Tx } from '../acceso.js';
import { transicionVenta } from '../dominio/estados.js';
import { totalLinea } from '../dominio/margen.js';
import {
  claveVenta,
  EVENTOS_CATALOGO_ESTUDIO,
  type EventoVentaCreada,
} from '../eventos.js';
import { bloquearVenta } from '../transiciones.js';
import { monto, reciboDe } from '../vistas.js';
import type {
  NuevaVentaCatalogo,
  ProductoCatalogo,
  ProductoOfrecido,
  ResumenVentaCatalogo,
  VentasCatalogoPort,
} from './ventas-catalogo.js';

type ProductoBloqueado = {
  nombre: string;
  medidas: string | null;
  precio_venta: string;
  costo: string;
  estado: EstadoProducto;
};

/**
 * VENTAS_CATALOGO (plan 013 §6.6): lo que el catálogo del estudio cumple para
 * terminaciones, dentro de su transacción. Solo usa Prisma, el outbox, la
 * auditoría y el reloj (globales). Quien llama hace `outbox.notify()` después
 * del commit.
 */
@Injectable()
export class VentasCatalogoReal implements VentasCatalogoPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** El producto con `FOR SHARE`: una edición simultánea espera al commit. */
  private async producto(tx: Tx, id: string) {
    const [p] = await tx.$queryRaw<ProductoBloqueado[]>`
      SELECT nombre, medidas, precio_venta::text, costo::text, estado
      FROM productos_catalogo WHERE id = ${id}::uuid FOR SHARE`;
    return p ?? null;
  }

  async ofrecer(tx: Tx, productoId: string): Promise<ProductoOfrecido> {
    const p = await this.producto(tx, productoId);
    if (!p || p.estado !== 'ACTIVO')
      throw new ErrorNegocio('PRODUCTO_INACTIVO');
    return {
      nombre: p.nombre,
      medidas: p.medidas,
      precioVenta: monto(p.precio_venta),
    };
  }

  async crearVenta(tx: Tx, v: NuevaVentaCatalogo): Promise<string> {
    const p = await this.producto(tx, v.productoId);
    // H6: un producto inactivado después de ofrecerlo se vende igual.
    if (!p) throw new ErrorNegocio('PRODUCTO_INACTIVO');
    const total = totalLinea(v.cantidad, v.precioUnitario);
    const costo = totalLinea(v.cantidad, p.costo);
    const venta = await tx.venta.create({
      data: {
        obraId: v.obraId,
        clienteId: v.clienteId,
        total,
        costo,
        creadaPor: v.usuarioId,
        lineas: {
          create: {
            productoId: v.productoId,
            descripcion: v.descripcion,
            cantidad: monto(v.cantidad),
            precioUnitario: monto(v.precioUnitario),
            costoUnitario: monto(p.costo),
          },
        },
      },
    });
    await this.auditoria.registrar(
      {
        accion: 'CATALOGO_VENTA_CREADA',
        usuarioId: v.usuarioId,
        contexto: v.contexto,
        entidad: 'venta',
        entidadId: venta.id,
        obraId: v.obraId,
        detalle: {
          productoId: v.productoId,
          descripcion: v.descripcion,
          cantidad: monto(v.cantidad),
          precioUnitario: monto(v.precioUnitario),
          costoUnitario: monto(p.costo),
          total,
          costo,
        },
      },
      tx,
    );
    await this.outbox.add(tx, {
      topic: EVENTOS_CATALOGO_ESTUDIO.ventaCreada,
      key: claveVenta(venta.id),
      payload: { ventaId: venta.id } satisfies EventoVentaCreada,
    });
    return venta.id;
  }

  async anular(
    tx: Tx,
    ventaId: string,
    motivo: string,
    usuarioId: string,
    contexto?: ContextoPeticion,
  ): Promise<void> {
    const v = await bloquearVenta(tx, ventaId);
    const t = transicionVenta(v.estado, 'ANULAR', 'ARQ', {
      pagoVivo: v.pagoVivo,
    });
    if (!t.ok)
      throw new ErrorNegocio(
        t.error,
        t.error === 'TRANSICION_INVALIDA'
          ? 'No se puede anular la venta en este estado'
          : undefined,
      );
    await tx.venta.update({
      where: { id: ventaId },
      data: {
        estado: t.a,
        anuladaPor: usuarioId,
        anuladaEn: this.reloj.ahora(),
        motivoAnulacion: motivo,
        version: { increment: 1 },
      },
    });
    await this.auditoria.registrar(
      {
        accion: 'CATALOGO_VENTA_ANULADA',
        usuarioId,
        contexto,
        entidad: 'venta',
        entidadId: ventaId,
        obraId: v.obraId,
        detalle: { de: v.estado, a: t.a, motivo, total: monto(v.total) },
      },
      tx,
    );
  }

  async resumen(
    ventaIds: readonly string[],
    tx: Tx = this.prisma,
  ): Promise<Map<string, ResumenVentaCatalogo>> {
    if (ventaIds.length === 0) return new Map();
    const vs = await tx.venta.findMany({
      where: { id: { in: [...ventaIds] } },
      include: {
        pagos: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] },
      },
    });
    return new Map(
      vs.map((v) => {
        const ultimo = v.pagos[0] ?? null;
        const vivo = v.pagos.find(
          (p) => p.estado === 'SUBIDO' || p.estado === 'VALIDADO',
        );
        return [
          v.id,
          {
            estado: v.estado,
            total: monto(v.total),
            pagoVivo: vivo?.estado ?? null,
            recibo:
              v.pagos.find((p) => p.estado === 'VALIDADO')?.reciboNumero ??
              null,
            pago: ultimo && {
              id: ultimo.id,
              estado: ultimo.estado,
              motivo: ultimo.motivoRechazo,
              recibo: reciboDe(ultimo),
            },
          },
        ];
      }),
    );
  }

  async productos(
    productoIds: readonly string[],
    tx: Tx = this.prisma,
  ): Promise<Map<string, ProductoCatalogo>> {
    const ids = [...new Set(productoIds)];
    if (ids.length === 0) return new Map();
    const ps = await tx.productoCatalogo.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        nombre: true,
        medidas: true,
        costo: true,
        estado: true,
        fotos: {
          orderBy: [{ orden: 'asc' }, { id: 'asc' }],
          select: {
            archivoId: true,
            archivo: { select: { miniaturaKey: true } },
          },
        },
      },
    });
    return new Map(
      ps.map((p) => [
        p.id,
        {
          id: p.id,
          nombre: p.nombre,
          medidas: p.medidas,
          costo: monto(p.costo),
          estado: p.estado,
          fotos: p.fotos.map((f) => ({
            archivoId: f.archivoId,
            miniatura: Boolean(f.archivo.miniaturaKey),
          })),
        },
      ]),
    );
  }

  async esFotoDeProducto(
    productoId: string,
    archivoId: string,
  ): Promise<boolean> {
    const n = await this.prisma.fotoProductoCatalogo.count({
      where: { productoId, archivoId },
    });
    return n > 0;
  }
}
