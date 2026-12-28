import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import {
  ALMACENAMIENTO,
  type AlmacenamientoPort,
} from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { GeneradorPdf } from '../../../workers/pdf/generador-pdf.js';
import { plantillaRecibo } from '../../../workers/pdf/plantillas/recibo-oscura.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { nombreCliente } from '../../cobros/vistas.js';
import { DocumentoService } from '../../presupuestos/envio/documento.service.js';
import { ENTIDAD_RECIBO } from '../archivos/registro.js';
import { EVENTOS_GASTOS_CLIENTE, type EventoMovimiento } from '../eventos.js';
import { monto } from '../vistas.js';

/** Concepto del recibo (plan §6.5): el depósito al fondo lo dice. */
export const conceptoRecibo = (tipo: string) =>
  tipo === 'DEPOSITO'
    ? 'Gastos del cliente: depósito al fondo'
    : 'Gastos del cliente';

/**
 * Recibo interno REC de un pago o depósito validado (plan 012 §6.5, MVP
 * §18.2): misma plantilla y serie que la 004, con el concepto "Gastos del
 * cliente". El consumidor `gastos-cliente-recibos` lo archiva en la carpeta
 * del cliente (como obras/cancelacion/liquidacion.service.ts); mientras
 * tanto, la descarga lo arma en el momento.
 */
@Injectable()
export class RecibosGastosCliente {
  constructor(
    private readonly prisma: PrismaService,
    private readonly archivos: ArchivosService,
    private readonly generador: GeneradorPdf,
    private readonly documentos: DocumentoService,
    @Inject(ALMACENAMIENTO) private readonly almacenamiento: AlmacenamientoPort,
  ) {}

  private datos(movimientoId: string) {
    return this.prisma.movimientoCuentaCliente.findUnique({
      where: { id: movimientoId },
      include: {
        cuenta: {
          select: {
            moneda: true,
            obra: {
              select: {
                id: true,
                nombre: true,
                presupuesto: { select: { direccion: true } },
                cliente: {
                  select: { nombre: true, apellido: true, razonSocial: true },
                },
              },
            },
          },
        },
      },
    });
  }

  async renderizar(movimientoId: string): Promise<Buffer> {
    const m = await this.datos(movimientoId);
    if (!m?.reciboNumero || !m.monto || !m.fechaAcreditacion)
      throw new Error(`Movimiento sin recibo: ${movimientoId}`);
    const { obra } = m.cuenta;
    const html = plantillaRecibo({
      numero: m.reciboNumero,
      emitidoEn: m.reciboEmitidoEn ?? m.revisadoEn ?? m.createdAt,
      cliente: nombreCliente(obra.cliente),
      obra: [obra.nombre, obra.presupuesto.direccion]
        .filter(Boolean)
        .join(' — '),
      concepto: conceptoRecibo(m.tipo),
      monto: monto(m.monto),
      moneda: m.cuenta.moneda,
      medio: m.medio,
      fechaAcreditacion: m.fechaAcreditacion,
      ...(await this.documentos.firmante()),
    });
    return Buffer.from(await this.generador.generar(html));
  }

  /** Archiva el PDF del recibo; idempotente. */
  @OnOutboxMessage(EVENTOS_GASTOS_CLIENTE.pagoValidado, {
    consumer: 'gastos-cliente-recibos',
  })
  async alValidar({ movimientoId }: EventoMovimiento): Promise<void> {
    const m = await this.datos(movimientoId);
    if (!m?.reciboNumero || m.reciboPdfKey) return;
    const archivo = await this.archivos.registrar({
      entidad: ENTIDAD_RECIBO,
      entidadId: m.cuenta.obra.id,
      nombre: `${m.reciboNumero}.pdf`,
      mime: 'application/pdf',
      contenido: await this.renderizar(movimientoId),
      subidoPorId: m.revisadoPor ?? m.subidoPor,
    });
    await this.prisma.movimientoCuentaCliente.update({
      where: { id: movimientoId },
      data: { reciboPdfKey: archivo.storageKey },
    });
  }

  /** El PDF archivado o, si el consumidor todavía no terminó, armado en el momento. */
  async pdf(r: { id: string; numero: string; pdfKey: string | null }) {
    return {
      nombre: `${r.numero}.pdf`,
      contenido: r.pdfKey
        ? await this.almacenamiento.descargar(r.pdfKey)
        : await this.renderizar(r.id),
    };
  }
}
