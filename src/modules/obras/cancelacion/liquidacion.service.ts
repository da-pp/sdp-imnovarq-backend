import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage, Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import {
  ALMACENAMIENTO,
  type AlmacenamientoPort,
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../../common/puertos.js';
import { hoyEnArgentina } from '../../cobros/disparadores/fechas.js';
import type {
  Devolucion,
  LiquidacionCancelacion,
  Moneda,
  Prisma,
} from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { GeneradorPdf } from '../../../workers/pdf/generador-pdf.js';
import { plantillaDevolucion } from '../../../workers/pdf/plantillas/devolucion-oscura.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { tipoReal } from '../../archivos/tipos.js';
import {
  type ArchivoSubido,
  TAMANO_MAXIMO_COMPROBANTE,
} from '../../cobros/comprobantes/comprobantes.service.js';
import { EVENTOS_COBROS, type EventoCuota } from '../../cobros/eventos.js';
import { siguienteNumeroDe } from '../../numeracion/numeracion.js';
import { DocumentoService } from '../../presupuestos/envio/documento.service.js';
import { AccesoObras, esCliente } from '../acceso.js';
import { EVENTOS_OBRAS } from '../eventos.js';
import { sentido } from './saldo.js';

type Tx = Prisma.TransactionClient;

const monto = (d: { toFixed(n: number): string } | null | undefined) =>
  d ? d.toFixed(2) : '0.00';
const dia = (d: Date) => d.toISOString().slice(0, 10);

export const vistaDevolucion = (d: Devolucion) => ({
  id: d.id,
  numero: d.numero,
  monto: monto(d.monto),
  moneda: d.moneda,
  medio: d.medio,
  fecha: dia(d.fecha),
  registradaEn: d.createdAt.toISOString(),
});

export const vistaLiquidacion = (
  l: LiquidacionCancelacion & { devolucion?: Devolucion | null },
) => {
  const saldo = monto(l.saldo);
  return {
    id: l.id,
    moneda: l.moneda,
    cobrado: monto(l.cobrado),
    ejecutado: monto(l.ejecutado),
    comprometido: monto(l.comprometido),
    gastos: monto(l.gastos),
    saldo,
    sentido: sentido(saldo),
    estado: l.estado,
    confirmadoEn: l.confirmadoEn?.toISOString() ?? null,
    cuotaId: l.cuotaId,
    saldadaEn: l.saldadaEn?.toISOString() ?? null,
    devolucion: l.devolucion ? vistaDevolucion(l.devolucion) : null,
  };
};

export type DatosDevolucion = {
  moneda: Moneda;
  medio: 'TRANSFERENCIA' | 'EFECTIVO';
  fecha: string;
};

type EventoDevolucion = { devolucionId: string };

export const CONCEPTO_SALDO = 'Saldo por cancelación';

/**
 * T036 (CA-7.2, N-017): la liquidación confirmada se salda. Si el cliente
 * debe, con una cuota «Saldo por cancelación» que paga por el circuito de
 * la 004; si el estudio devuelve, con la devolución y su constancia.
 */
@Injectable()
export class LiquidacionObras {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly acceso: AccesoObras,
    private readonly archivos: ArchivosService,
    private readonly auditoria: AuditoriaService,
    private readonly generador: GeneradorPdf,
    private readonly documentos: DocumentoService,
    @Inject(ALMACENAMIENTO) private readonly almacenamiento: AlmacenamientoPort,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** La ven la Arquitecta y Administración; no el cliente (CA-7.2). */
  async ver(u: UsuarioActual, obraId: string) {
    await this.acceso.obra(u, obraId);
    if (esCliente(u)) throw new ErrorNegocio('SIN_PERMISO');
    const l = await this.prisma.liquidacionCancelacion.findMany({
      where: { obraId },
      orderBy: { moneda: 'asc' },
      include: { devolucion: true },
    });
    return l.map(vistaLiquidacion);
  }

  private async una(obraId: string, moneda: Moneda) {
    const l = await this.prisma.liquidacionCancelacion.findUnique({
      where: { obraId_moneda: { obraId, moneda } },
      include: { devolucion: true },
    });
    if (!l) throw new ErrorNegocio('NO_ENCONTRADO');
    return l;
  }

  /**
   * Administración confirma el saldo propuesto; repetir no cambia nada. Si
   * el cliente debe, en la misma transacción se crea la cuota de saldo,
   * habilitada; con saldo cero, queda saldada.
   */
  async confirmar(u: UsuarioActual, obraId: string, moneda: Moneda) {
    const obra = await this.acceso.obra(u, obraId);
    if (u.perfil !== 'ADMINISTRACION') throw new ErrorNegocio('SIN_PERMISO');
    const l = await this.una(obraId, moneda);
    if (l.estado !== 'PROPUESTA') return vistaLiquidacion(l);
    const s = sentido(monto(l.saldo));
    const ahora = this.reloj.ahora();
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.liquidacionCancelacion.updateMany({
        where: { id: l.id, estado: 'PROPUESTA' },
        data: {
          estado: s === 'SALDADO' ? 'SALDADA' : 'CONFIRMADA',
          confirmadoPor: u.id,
          confirmadoEn: ahora,
          ...(s === 'SALDADO' && { saldadaEn: ahora }),
        },
      });
      if (!count || s !== 'COBRAR') return;
      const ultima = await tx.cuota.aggregate({
        where: { presupuestoId: obra.presupuestoId },
        _max: { numero: true },
      });
      const cuota = await tx.cuota.create({
        data: {
          presupuestoId: obra.presupuestoId,
          obraId: obra.id,
          numero: (ultima._max.numero ?? 0) + 1,
          concepto: CONCEPTO_SALDO,
          monto: l.saldo.abs(),
          moneda,
          disparadorTipo: 'HITO_EVENTO',
          disparadorValor: { hito: 'Cancelación de la obra' },
          estado: 'HABILITADA',
          habilitadaEn: ahora,
        },
      });
      await tx.liquidacionCancelacion.update({
        where: { id: l.id },
        data: { cuotaId: cuota.id },
      });
      await this.outbox.add(tx, {
        topic: EVENTOS_COBROS.cuotaHabilitada,
        key: cuota.id,
        payload: { cuotaId: cuota.id } satisfies EventoCuota,
      });
    });
    this.outbox.notify();
    return vistaLiquidacion(await this.una(obraId, moneda));
  }

  /** Pagar la cuota de saldo salda su liquidación; idempotente. */
  @OnOutboxMessage(EVENTOS_COBROS.cuotaPagada, {
    consumer: 'obras-liquidacion',
  })
  async alPagarCuota({ cuotaId }: EventoCuota): Promise<void> {
    await this.prisma.liquidacionCancelacion.updateMany({
      where: { cuotaId, estado: 'CONFIRMADA' },
      data: { estado: 'SALDADA', saldadaEn: this.reloj.ahora() },
    });
  }

  /**
   * Administración registra que el estudio devolvió el saldo, con el
   * comprobante de su transferencia (o el recibo firmado): una por
   * liquidación, por el total; la constancia se numera DEV-AAAA-NNNN.
   */
  async devolver(
    u: UsuarioActual,
    obraId: string,
    d: DatosDevolucion,
    adjunto: ArchivoSubido | undefined,
  ) {
    await this.acceso.obra(u, obraId);
    if (u.perfil !== 'ADMINISTRACION') throw new ErrorNegocio('SIN_PERMISO');
    const l = await this.una(obraId, d.moneda);
    if (
      l.estado !== 'CONFIRMADA' ||
      sentido(monto(l.saldo)) !== 'DEVOLVER' ||
      l.devolucion
    )
      throw new ErrorNegocio(
        'TRANSICION_INVALIDA',
        'Solo se registra la devolución de un saldo a favor del cliente ya confirmado, una vez',
      );
    const mime = adjunto ? tipoReal(adjunto.buffer) : null;
    if (!adjunto || !mime || adjunto.buffer.length > TAMANO_MAXIMO_COMPROBANTE)
      throw new ErrorNegocio('ARCHIVO_INVALIDO');
    const archivo = await this.archivos.registrar({
      entidad: 'obra',
      entidadId: obraId,
      nombre: adjunto.originalname || 'devolucion',
      mime,
      contenido: adjunto.buffer,
      subidoPorId: u.id,
    });
    const ahora = this.reloj.ahora();
    try {
      await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.liquidacionCancelacion.updateMany({
          where: { id: l.id, estado: 'CONFIRMADA' },
          data: { estado: 'SALDADA', saldadaEn: ahora },
        });
        if (!count) throw new ErrorNegocio('TRANSICION_INVALIDA');
        const dev = await tx.devolucion.create({
          data: {
            liquidacionId: l.id,
            monto: l.saldo,
            moneda: d.moneda,
            medio: d.medio,
            fecha: new Date(`${d.fecha}T00:00:00Z`),
            adjuntoId: archivo.id,
            numero: await siguienteNumeroDe(
              tx,
              'DEV',
              hoyEnArgentina(ahora).getUTCFullYear(),
            ),
            registradaPor: u.id,
          },
        });
        await this.auditoria.registrar(
          {
            accion: 'DEVOLUCION_REGISTRADA',
            usuarioId: u.id,
            entidad: 'devolucion',
            entidadId: dev.id,
            obraId,
            detalle: {
              numero: dev.numero,
              monto: monto(dev.monto),
              moneda: dev.moneda,
              medio: dev.medio,
            },
          },
          tx,
        );
        await this.outbox.add(tx, {
          topic: EVENTOS_OBRAS.devolucionRegistrada,
          key: `devolucion-${dev.id}`,
          payload: { devolucionId: dev.id } satisfies EventoDevolucion,
        });
      });
    } catch (e) {
      // Dos registros a la vez: el segundo choca con el único por liquidación.
      if ((e as { code?: string }).code === 'P2002')
        throw new ErrorNegocio('TRANSICION_INVALIDA');
      throw e;
    }
    this.outbox.notify();
    return vistaLiquidacion(await this.una(obraId, d.moneda));
  }

  private async datosConstancia(devolucionId: string) {
    return this.prisma.devolucion.findUniqueOrThrow({
      where: { id: devolucionId },
      include: {
        liquidacion: {
          select: {
            obra: {
              select: {
                id: true,
                nombre: true,
                presupuesto: { select: { direccion: true } },
                cliente: {
                  select: {
                    nombre: true,
                    apellido: true,
                    razonSocial: true,
                    email: true,
                    usuario: { select: { email: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
  }

  async renderizar(devolucionId: string): Promise<Buffer> {
    const d = await this.datosConstancia(devolucionId);
    const { obra } = d.liquidacion;
    const c = obra.cliente;
    const html = plantillaDevolucion({
      numero: d.numero,
      emitidoEn: d.createdAt,
      cliente: c.razonSocial ?? `${c.nombre} ${c.apellido}`.trim(),
      obra: [obra.nombre, obra.presupuesto.direccion]
        .filter(Boolean)
        .join(' — '),
      monto: monto(d.monto),
      moneda: d.moneda,
      medio: d.medio,
      fecha: d.fecha,
      ...(await this.documentos.firmante()),
    });
    return Buffer.from(await this.generador.generar(html));
  }

  /** Archiva la constancia y se la manda al titular; idempotente en el PDF. */
  @OnOutboxMessage(EVENTOS_OBRAS.devolucionRegistrada, {
    consumer: 'obras-devoluciones',
  })
  async alRegistrar({ devolucionId }: EventoDevolucion): Promise<void> {
    const d = await this.datosConstancia(devolucionId);
    const { obra } = d.liquidacion;
    if (!d.pdfKey) {
      const archivo = await this.archivos.registrar({
        entidad: 'obra',
        entidadId: obra.id,
        nombre: `${d.numero}.pdf`,
        mime: 'application/pdf',
        contenido: await this.renderizar(devolucionId),
        subidoPorId: d.registradaPor,
      });
      await this.prisma.devolucion.update({
        where: { id: devolucionId },
        data: { pdfKey: archivo.storageKey },
      });
    }
    const para = obra.cliente.usuario?.email ?? obra.cliente.email;
    if (para)
      await this.notificador.enviar({
        tipo: 'DEVOLUCION_REGISTRADA',
        para,
        datos: {
          devolucionId,
          numero: d.numero,
          monto: monto(d.monto),
          moneda: d.moneda,
          nombre: obra.nombre,
        },
      });
  }

  /** El estudio y el cliente dueño de la obra. */
  async pdf(u: UsuarioActual, devolucionId: string) {
    const d = await this.prisma.devolucion.findUnique({
      where: { id: devolucionId },
      include: { liquidacion: { select: { obraId: true } } },
    });
    if (!d) throw new ErrorNegocio('NO_ENCONTRADO');
    await this.acceso.obra(u, d.liquidacion.obraId);
    if (
      !esCliente(u) &&
      u.perfil !== 'ARQUITECTA' &&
      u.perfil !== 'ADMINISTRACION'
    )
      throw new ErrorNegocio('NO_ENCONTRADO');
    return {
      nombre: `${d.numero}.pdf`,
      contenido: d.pdfKey
        ? await this.almacenamiento.descargar(d.pdfKey)
        : await this.renderizar(devolucionId),
    };
  }
}
