import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { MedioPago, PagoVenta } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { hoyEnArgentina } from '../../cobros/disparadores/fechas.js';
import { nombreCliente } from '../../cobros/vistas.js';
import { aDia, aFecha } from '../../cronograma/dias.js';
import { siguienteNumeroDe } from '../../numeracion/numeracion.js';
import {
  AccesoCatalogoEstudio,
  esUuid,
  exigirAdministracion,
  exigirFechaPasada,
  exigirObraConMovimiento,
  type Tx,
} from '../acceso.js';
import { exigirComprobanteVenta } from '../archivos/registro.js';
import { transicionPagoVenta, transicionVenta } from '../dominio/estados.js';
import type {
  FiltroPagosVenta,
  NuevoPagoManualVenta,
  NuevoPagoVenta,
  RechazoPagoVenta,
  ValidacionPagoVenta,
} from '../esquemas.js';
import {
  claveVenta,
  EVENTOS_CATALOGO_ESTUDIO,
  type EventoPagoVenta,
} from '../eventos.js';
import {
  bloquearObraCompartida,
  bloquearPago,
  bloquearVenta,
} from '../transiciones.js';
import { monto, pagoVista } from '../vistas.js';

const ENTIDAD = 'pago-venta';

/** Alta de un pago: lo que se compara en la idempotencia y se guarda. */
type Alta = {
  id: string;
  ventaId: string;
  fecha: string;
  medio: MedioPago;
  archivoId: string;
};

/**
 * Cobro de las ventas del catálogo (RF-4, H7, plan §6.4): pago único por el
 * total con el circuito y los permisos de `comprobantes-recibos` de la 004
 * (N-059), sin tocar sus cuotas, pagos ni recibos; el recibo REC comparte la
 * serie. Un solo pago vivo por venta (índice parcial). Orden de bloqueo:
 * obra (`FOR SHARE`) → venta (`FOR UPDATE`) → pago.
 */
@Injectable()
export class PagosVentaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly archivos: ArchivosService,
    private readonly acceso: AccesoCatalogoEstudio,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  private async publicar(db: Tx, id: string) {
    const p = await db.pagoVenta.findUniqueOrThrow({
      where: { id },
      include: { venta: { select: { id: true, estado: true } } },
    });
    return {
      pago: pagoVista(p),
      venta: { id: p.venta.id, estado: p.venta.estado },
    };
  }

  /** Año argentino del recibo: un pago del 31/12 a la noche es de ese año. */
  private numeroRecibo(tx: Tx, ahora: Date) {
    return siguienteNumeroDe(tx, 'REC', hoyEnArgentina(ahora).getUTCFullYear());
  }

  /**
   * Alta idempotente de un pago: obra `FOR SHARE` con la obra abierta (H11),
   * venta `FOR UPDATE` POR_COBRAR (si no, 409 TRANSICION_INVALIDA) y sin pago
   * vivo (409 PAGO_VENTA_EN_CURSO), comprobante de quien registra y sin usar,
   * el pago, auditoría y outbox. El pago manual nace VALIDADO y cobra la venta.
   */
  private async alta(
    u: UsuarioActual,
    a: Alta,
    o: {
      obraId: string;
      validado: boolean;
      contexto?: ContextoPeticion;
    },
  ) {
    const r = await altaIdempotente({
      id: a.id,
      buscar: (id) => this.prisma.pagoVenta.findUnique({ where: { id } }),
      igual: (x: PagoVenta) =>
        mismoCuerpo(a, {
          id: x.id,
          ventaId: x.ventaId,
          fecha: aDia(x.fecha),
          medio: x.medio,
          archivoId: x.comprobanteArchivoId,
        }),
      publicar: (x) => this.publicar(this.prisma, x.id),
      crear: () =>
        this.prisma.$transaction(async (tx) => {
          exigirObraConMovimiento(await bloquearObraCompartida(tx, o.obraId));
          const v = await bloquearVenta(tx, a.ventaId);
          if (v.estado !== 'POR_COBRAR')
            throw new ErrorNegocio(
              'TRANSICION_INVALIDA',
              'La venta no está por cobrar',
            );
          if (v.pagoVivo !== null)
            throw new ErrorNegocio('PAGO_VENTA_EN_CURSO');
          await exigirComprobanteVenta(tx, o.obraId, a.archivoId, u);
          const ahora = this.reloj.ahora();
          const reciboNumero = o.validado
            ? await this.numeroRecibo(tx, ahora)
            : null;
          await tx.pagoVenta.create({
            data: {
              id: a.id,
              ventaId: v.id,
              estado: o.validado ? 'VALIDADO' : 'SUBIDO',
              monto: monto(v.total),
              fecha: aFecha(a.fecha),
              medio: a.medio,
              comprobanteArchivoId: a.archivoId,
              subidoPor: u.id,
              ...(o.validado && {
                fechaAcreditacion: aFecha(a.fecha),
                revisadoPor: u.id,
                revisadoEn: ahora,
                reciboNumero,
                reciboEmitidoEn: ahora,
              }),
            },
          });
          if (o.validado) await this.cobrar(tx, v, ahora);
          await this.auditoria.registrar(
            {
              accion: o.validado
                ? 'CATALOGO_PAGO_MANUAL'
                : 'CATALOGO_COMPROBANTE_SUBIDO',
              usuarioId: u.id,
              contexto: o.contexto,
              entidad: ENTIDAD,
              entidadId: a.id,
              obraId: o.obraId,
              detalle: {
                ventaId: v.id,
                monto: monto(v.total),
                fecha: a.fecha,
                medio: a.medio,
                archivoId: a.archivoId,
                recibo: reciboNumero,
              },
            },
            tx,
          );
          await this.outbox.add(tx, {
            topic: o.validado
              ? EVENTOS_CATALOGO_ESTUDIO.pagoValidado
              : EVENTOS_CATALOGO_ESTUDIO.comprobanteSubido,
            key: claveVenta(v.id),
            payload: { pagoId: a.id } satisfies EventoPagoVenta,
          });
          return this.publicar(tx, a.id);
        }),
    });
    if (!r.existente) this.outbox.notify();
    return r;
  }

  /** POR_COBRAR → COBRADA (sistema, al validarse su pago). */
  private async cobrar(
    tx: Tx,
    v: { id: string; estado: Parameters<typeof transicionVenta>[0] },
    ahora: Date,
  ) {
    const t = transicionVenta(v.estado, 'COBRAR', 'SISTEMA');
    if (!t.ok)
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'La venta no está por cobrar',
      );
    await tx.venta.update({
      where: { id: v.id },
      data: { estado: t.a, cobradaEn: ahora, version: { increment: 1 } },
    });
  }

  /**
   * CA-4.2: el titular o un contacto Completo sube el comprobante de la
   * transferencia por el total; queda SUBIDO hasta que Administración lo
   * revise. Idempotente.
   */
  async pagar(
    u: UsuarioActual,
    ventaId: string,
    p: NuevoPagoVenta,
    contexto?: ContextoPeticion,
  ) {
    const { obra } = await this.acceso.ventaConObra(u, ventaId);
    await this.acceso.exigirClienteQueDecide(u, obra.clienteId);
    exigirFechaPasada(p.fecha, this.reloj);
    return this.alta(
      u,
      {
        id: p.id,
        ventaId,
        fecha: p.fecha,
        medio: 'TRANSFERENCIA',
        archivoId: p.comprobanteId,
      },
      { obraId: obra.id, validado: false, contexto },
    );
  }

  /**
   * H7: Administración registra un pago en efectivo con recibo firmado o una
   * transferencia sin comprobante del cliente. Nace VALIDADO con recibo REC y
   * cobra la venta, con el mismo aviso que validar.
   */
  async pagoManual(
    u: UsuarioActual,
    ventaId: string,
    p: NuevoPagoManualVenta,
    contexto?: ContextoPeticion,
  ) {
    exigirAdministracion(u);
    const { obra } = await this.acceso.ventaConObra(u, ventaId);
    exigirFechaPasada(p.fechaAcreditacion, this.reloj);
    return this.alta(
      u,
      {
        id: p.id,
        ventaId,
        fecha: p.fechaAcreditacion,
        medio: p.medio,
        archivoId: p.adjuntoId,
      },
      { obraId: obra.id, validado: true, contexto },
    );
  }

  /** El pago con la obra de su venta; si no existe, 404. */
  private async pago(id: string) {
    const p = esUuid(id)
      ? await this.prisma.pagoVenta.findUnique({
          where: { id },
          include: { venta: { select: { id: true, obraId: true } } },
        })
      : null;
    if (!p) throw new ErrorNegocio('NO_ENCONTRADO');
    return p;
  }

  /**
   * Plan §6.4, validar paso a paso: venta y pago bloqueados en orden; primero
   * la versión (PAGO_VENTA_MODIFICADO), después el estado (409
   * COMPROBANTE_YA_REVISADO); VALIDADO con recibo REC de la serie de la 004;
   * la venta pasa a COBRADA; el PDF y el aviso salen por el outbox. En
   * cualquier estado de la obra: la plata ya llegó (H11).
   */
  async validar(
    u: UsuarioActual,
    id: string,
    v: ValidacionPagoVenta,
    contexto?: ContextoPeticion,
  ) {
    exigirAdministracion(u);
    exigirFechaPasada(v.fechaAcreditacion, this.reloj);
    return this.revisar(u, id, 'VALIDAR', v.version, contexto, {
      fechaAcreditacion: v.fechaAcreditacion,
    });
  }

  /** SUBIDO → RECHAZADO con motivo; la venta sigue POR_COBRAR. En cualquier estado de la obra. */
  async rechazar(
    u: UsuarioActual,
    id: string,
    r: RechazoPagoVenta,
    contexto?: ContextoPeticion,
  ) {
    exigirAdministracion(u);
    return this.revisar(u, id, 'RECHAZAR', r.version, contexto, {
      motivo: r.motivo,
    });
  }

  private async revisar(
    u: UsuarioActual,
    id: string,
    accion: 'VALIDAR' | 'RECHAZAR',
    version: number,
    contexto: ContextoPeticion | undefined,
    d: { fechaAcreditacion?: string; motivo?: string },
  ) {
    const p = await this.pago(id);
    await this.acceso.obra(u, p.venta.obraId);
    const r = await this.prisma.$transaction(async (tx) => {
      const venta = await bloquearVenta(tx, p.venta.id);
      const actual = await bloquearPago(tx, id, version);
      const t = transicionPagoVenta(actual.estado, accion, 'ADM');
      if (!t.ok)
        throw new ErrorNegocio(
          t.error === 'SIN_PERMISO' ? 'SIN_PERMISO' : 'COMPROBANTE_YA_REVISADO',
        );
      const ahora = this.reloj.ahora();
      const reciboNumero =
        accion === 'VALIDAR' ? await this.numeroRecibo(tx, ahora) : null;
      await tx.pagoVenta.update({
        where: { id },
        data:
          accion === 'VALIDAR'
            ? {
                estado: t.a,
                fechaAcreditacion: aFecha(d.fechaAcreditacion!),
                revisadoPor: u.id,
                revisadoEn: ahora,
                reciboNumero,
                reciboEmitidoEn: ahora,
                version: { increment: 1 },
              }
            : {
                estado: t.a,
                revisadoPor: u.id,
                revisadoEn: ahora,
                motivoRechazo: d.motivo,
                version: { increment: 1 },
              },
      });
      if (accion === 'VALIDAR') await this.cobrar(tx, venta, ahora);
      await this.auditoria.registrar(
        {
          accion:
            accion === 'VALIDAR'
              ? 'CATALOGO_PAGO_VALIDADO'
              : 'CATALOGO_COMPROBANTE_RECHAZADO',
          usuarioId: u.id,
          contexto,
          entidad: ENTIDAD,
          entidadId: id,
          obraId: venta.obraId,
          detalle: {
            ventaId: venta.id,
            monto: monto(actual.monto),
            fechaAcreditacion: d.fechaAcreditacion ?? null,
            recibo: reciboNumero,
            motivo: d.motivo ?? null,
          },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic:
          accion === 'VALIDAR'
            ? EVENTOS_CATALOGO_ESTUDIO.pagoValidado
            : EVENTOS_CATALOGO_ESTUDIO.comprobanteRechazado,
        key: claveVenta(venta.id),
        payload: { pagoId: id } satisfies EventoPagoVenta,
      });
      return this.publicar(tx, id);
    });
    this.outbox.notify();
    return r;
  }

  /** Panel de Administración (plan §6.4): pagos por estado con su venta, obra y cliente. */
  async panel(u: UsuarioActual, f: FiltroPagosVenta) {
    exigirAdministracion(u);
    const ps = await this.prisma.pagoVenta.findMany({
      where: { estado: f.estado },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 500,
      include: {
        venta: {
          select: {
            id: true,
            total: true,
            lineas: {
              select: { descripcion: true },
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              take: 1,
            },
            obra: { select: { id: true, nombre: true } },
            cliente: {
              select: { nombre: true, apellido: true, razonSocial: true },
            },
          },
        },
      },
    });
    return ps.map(({ venta, ...p }) => ({
      pago: pagoVista(p),
      venta: {
        id: venta.id,
        total: monto(venta.total),
        descripcion: venta.lineas[0]?.descripcion ?? '',
      },
      obra: { id: venta.obra.id, nombre: venta.obra.nombre },
      cliente: { nombre: nombreCliente(venta.cliente) },
    }));
  }

  /** El comprobante del pago, con el alcance de la obra (el Diseñador no). */
  async comprobante(u: UsuarioActual, id: string) {
    const p = await this.pago(id);
    await this.acceso.ventaConObra(u, p.venta.id);
    return this.archivos.abrir(p.comprobanteArchivoId, false);
  }

  /** El pago validado con recibo, con el alcance de la obra; sin recibo, 404. */
  async conRecibo(u: UsuarioActual, id: string) {
    const p = await this.pago(id);
    await this.acceso.ventaConObra(u, p.venta.id);
    if (!p.reciboNumero)
      throw new ErrorNegocio('NO_ENCONTRADO', 'El pago no tiene recibo');
    return { id: p.id, numero: p.reciboNumero, pdfKey: p.reciboPdfKey };
  }
}
