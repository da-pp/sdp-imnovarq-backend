import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoMateriales, exigirObraAbierta } from '../acceso.js';
import { ENTIDAD_COMPROBANTE } from '../archivos/registro.js';
import { transicionPedido } from '../dominio/estados.js';
import { resolverProgramacion } from '../entregas/programacion.js';
import type {
  CambioComprobante,
  FiltroCompras,
  NuevaCompra,
} from '../esquemas.js';
import {
  claveCompra,
  claveObraMateriales,
  EVENTOS_MATERIALES,
  type EventoCompraCliente,
  type EventoEntrega,
} from '../eventos.js';
import {
  APROBACION_COMPRA_CLIENTE,
  type AprobacionCompraClientePort,
} from '../puertos/puertos.js';
import {
  bloquearPedido,
  cambiarPedido,
  exigir,
  type Tx,
} from '../transiciones.js';
import {
  compraVista,
  entregaVista,
  INCLUDE_COMPRA,
  INCLUDE_ENTREGA,
} from '../vistas.js';

/** Compras de materiales (RF-3). */
@Injectable()
export class ComprasMaterial {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly acceso: AccesoMateriales,
    private readonly archivos: ArchivosService,
    @Inject(APROBACION_COMPRA_CLIENTE)
    private readonly aprobacion: AprobacionCompraClientePort,
  ) {}

  private async vista(id: string) {
    const c = await this.prisma.compraMaterial.findUniqueOrThrow({
      where: { id },
      include: {
        ...INCLUDE_COMPRA,
        entregas: {
          where: { tipo: 'COMPRA' },
          include: INCLUDE_ENTREGA,
        },
      },
    });
    return { ...compraVista(c), entrega: entregaVista(c.entregas[0], 'ARQ') };
  }

  /** El comprobante es un archivo subido para esta obra y sin usar. */
  private async exigirComprobante(tx: Tx, obraId: string, archivoId: string) {
    const a = await tx.archivo.findUnique({
      where: { id: archivoId },
      include: { compraComprobante: { select: { id: true } } },
    });
    if (
      !a ||
      a.entidad !== ENTIDAD_COMPROBANTE ||
      a.entidadId !== obraId ||
      a.compraComprobante
    )
      throw new ErrorNegocio('COMPROBANTE_INVALIDO');
  }

  /** CA-3.1 a 3.4: registra la compra y su entrega en tránsito, en una transacción. */
  async registrar(
    u: UsuarioActual,
    obraId: string,
    c: NuevaCompra,
    contexto?: ContextoPeticion,
  ) {
    const obra = await this.acceso.obraDeArquitecta(u, obraId);
    const previa = await this.prisma.compraMaterial.findUnique({
      where: { id: c.id },
    });
    if (previa) {
      if (previa.obraId !== obraId) throw new ErrorNegocio('CONFLICTO');
      return this.vista(previa.id);
    }
    exigirObraAbierta(obra);
    // 012 (plan §6.6): la solicitud aprobada solo vale si paga el cliente.
    if (c.solicitudId && c.paga !== 'CLIENTE')
      throw new ErrorNegocio(
        'VALIDACION',
        'solicitudId: solo cuando paga el cliente',
      );

    await this.prisma.$transaction(async (tx) => {
      const pedidos = [];
      for (const id of [...new Set(c.pedidoIds)].sort()) {
        const p = await bloquearPedido(tx, id);
        if (p.obraId !== obraId) throw new ErrorNegocio('PEDIDOS_DE_OTRA_OBRA');
        pedidos.push(p);
      }
      for (const p of pedidos)
        exigir(
          transicionPedido('COMPRAR', p.estado, 'ARQ'),
          'comprar un pedido sin aprobar',
        );
      if (c.comprobanteId)
        await this.exigirComprobante(tx, obraId, c.comprobanteId);
      const prog = await resolverProgramacion(tx, obra, c.entrega, u);

      await tx.compraMaterial.create({
        data: {
          id: c.id,
          obraId,
          proveedor: c.proveedor,
          monto: c.monto,
          moneda: c.moneda,
          paga: c.paga,
          comprobanteArchivoId: c.comprobanteId ?? null,
          registradaPor: u.id,
        },
      });
      // 012 CA-2.4 (N-052): si paga el cliente, el gasto entra en su cuenta en
      // esta misma transacción (cuenta configurada y, sobre el umbral, una
      // solicitud aprobada y sin usar); si no se puede, no hay compra.
      // Orden de bloqueos (plan 012 §10): pedidos → cuenta → solicitud.
      if (c.paga === 'CLIENTE')
        await this.aprobacion.cargarCompra(tx, {
          compraId: c.id,
          obraId,
          monto: c.monto,
          moneda: c.moneda,
          proveedor: c.proveedor,
          solicitudId: c.solicitudId ?? null,
          materiales: pedidos.map((p) => p.material),
          usuarioId: u.id,
          contexto,
        });
      const entrega = await tx.entregaMaterial.create({
        data: {
          obraId,
          tipo: 'COMPRA',
          compraId: c.id,
          ...prog,
          registradaPor: u.id,
          pedidos: { create: pedidos.map((p) => ({ pedidoId: p.id })) },
        },
      });
      await tx.cambioEstadoEntrega.create({
        data: {
          entregaId: entrega.id,
          de: null,
          a: 'EN_TRANSITO',
          usuarioId: u.id,
          fechaNueva: prog.fecha,
        },
      });
      for (const p of pedidos)
        await cambiarPedido(tx, p, 'COMPRADO', {
          usuarioId: u.id,
          extra: { compraId: c.id },
        });

      await this.auditoria.registrar(
        {
          accion: 'MATERIALES_COMPRA_REGISTRADA',
          usuarioId: u.id,
          contexto,
          entidad: 'compra-material',
          entidadId: c.id,
          obraId,
          detalle: {
            proveedor: c.proveedor,
            monto: c.monto,
            moneda: c.moneda,
            paga: c.paga,
            pedidos: pedidos.length,
          },
        },
        tx,
      );
      if (prog.fueraReglamento)
        await this.auditoria.registrar(
          {
            accion: 'MATERIALES_ENTREGA_FUERA_REGLAMENTO',
            usuarioId: u.id,
            contexto,
            entidad: 'entrega-material',
            entidadId: entrega.id,
            obraId,
            detalle: {
              fecha: c.entrega.fecha,
              desde: c.entrega.desde,
              hasta: c.entrega.hasta,
              motivo: prog.motivoFueraReglamento,
            },
          },
          tx,
        );
      const ev: EventoEntrega = {
        obraId,
        entregaId: entrega.id,
        usuarioId: u.id,
      };
      await this.outbox.add(tx, {
        topic: EVENTOS_MATERIALES.entregaProgramada,
        key: claveObraMateriales(obraId),
        payload: ev,
      });
      if (c.paga === 'CLIENTE') {
        const e: EventoCompraCliente = {
          compraId: c.id,
          obraId,
          monto: c.monto,
          moneda: c.moneda,
          comprobanteId: c.comprobanteId ?? null,
        };
        await this.outbox.add(tx, {
          topic: EVENTOS_MATERIALES.compraClienteRegistrada,
          key: claveCompra(c.id),
          payload: e,
        });
      }
    });
    this.outbox.notify();
    return this.vista(c.id);
  }

  /** H7: el comprobante se suma o se reemplaza después. */
  async cambiarComprobante(
    u: UsuarioActual,
    id: string,
    cuerpo: CambioComprobante,
    contexto?: ContextoPeticion,
  ) {
    const compra = await this.prisma.compraMaterial.findUnique({
      where: { id },
    });
    if (!compra) throw new ErrorNegocio('NO_ENCONTRADO');
    await this.acceso.obraDeArquitecta(u, compra.obraId);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM compras_material WHERE id = ${id}::uuid FOR UPDATE`;
      const actual = await tx.compraMaterial.findUniqueOrThrow({
        where: { id },
      });
      if (actual.version !== cuerpo.version)
        throw new ErrorNegocio(
          'CONFLICTO',
          'La compra cambió mientras la mirabas; recargala',
        );
      await this.exigirComprobante(tx, actual.obraId, cuerpo.comprobanteId);
      await tx.compraMaterial.update({
        where: { id },
        data: {
          comprobanteArchivoId: cuerpo.comprobanteId,
          version: { increment: 1 },
        },
      });
      await this.auditoria.registrar(
        {
          accion: 'MATERIALES_COMPROBANTE_CAMBIADO',
          usuarioId: u.id,
          contexto,
          entidad: 'compra-material',
          entidadId: id,
          obraId: actual.obraId,
          detalle: {
            antes: actual.comprobanteArchivoId,
            despues: cuerpo.comprobanteId,
          },
        },
        tx,
      );
    });
    return this.vista(id);
  }

  /** CA-3.5: Administración (y la Arquitecta) en lectura; nunca suma monedas. */
  async listar(u: UsuarioActual, f: FiltroCompras) {
    if (u.perfil !== 'ARQUITECTA' && u.perfil !== 'ADMINISTRACION')
      throw new ErrorNegocio('SIN_PERMISO');
    const where: Prisma.CompraMaterialWhereInput = {
      ...(f.obraId && { obraId: f.obraId }),
      ...(f.moneda && { moneda: f.moneda }),
      ...((f.desde || f.hasta) && {
        registradaEn: {
          ...(f.desde && { gte: new Date(`${f.desde}T03:00:00Z`) }),
          ...(f.hasta && {
            lt: new Date(
              new Date(`${f.hasta}T03:00:00Z`).getTime() + 86_400_000,
            ),
          }),
        },
      }),
    };
    const cs = await this.prisma.compraMaterial.findMany({
      where,
      include: { ...INCLUDE_COMPRA, obra: { select: { nombre: true } } },
      orderBy: { registradaEn: 'desc' },
    });
    return cs.map(compraVista);
  }

  /** Compras de la obra para la pestaña Materiales. */
  async deObra(obraId: string) {
    const cs = await this.prisma.compraMaterial.findMany({
      where: { obraId },
      include: INCLUDE_COMPRA,
      orderBy: { registradaEn: 'asc' },
    });
    return cs.map(compraVista);
  }

  /** CA-3.6: la Arquitecta y Administración bajan el comprobante. */
  async comprobante(u: UsuarioActual, id: string) {
    if (u.perfil !== 'ARQUITECTA' && u.perfil !== 'ADMINISTRACION')
      throw new ErrorNegocio('SIN_PERMISO');
    const c = await this.prisma.compraMaterial.findUnique({ where: { id } });
    if (!c?.comprobanteArchivoId) throw new ErrorNegocio('NO_ENCONTRADO');
    return this.archivos.abrir(c.comprobanteArchivoId, false);
  }
}
