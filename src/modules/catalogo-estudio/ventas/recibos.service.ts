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
import { ENTIDAD_RECIBO_VENTA } from '../archivos/registro.js';
import { EVENTOS_CATALOGO_ESTUDIO, type EventoPagoVenta } from '../eventos.js';
import { monto } from '../vistas.js';

/** Concepto del recibo (plan §6.4). */
export const conceptoRecibo = (descripcion: string) =>
  `Venta del estudio: ${descripcion}`;

/**
 * Recibo interno REC de un pago de venta validado (plan 013 §6.4, MVP §18.2):
 * misma plantilla y serie que la 004, en ARS, con el concepto "Venta del
 * estudio". El consumidor `catalogo-estudio-recibos` lo archiva en la carpeta
 * del cliente; mientras tanto, la descarga lo arma en el momento.
 */
@Injectable()
export class RecibosCatalogoEstudio {
  constructor(
    private readonly prisma: PrismaService,
    private readonly archivos: ArchivosService,
    private readonly generador: GeneradorPdf,
    private readonly documentos: DocumentoService,
    @Inject(ALMACENAMIENTO) private readonly almacenamiento: AlmacenamientoPort,
  ) {}

  private datos(pagoId: string) {
    return this.prisma.pagoVenta.findUnique({
      where: { id: pagoId },
      include: {
        venta: {
          select: {
            lineas: {
              select: { descripcion: true },
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            },
            obra: {
              select: {
                id: true,
                nombre: true,
                presupuesto: { select: { direccion: true } },
              },
            },
            cliente: {
              select: { nombre: true, apellido: true, razonSocial: true },
            },
          },
        },
      },
    });
  }

  async renderizar(pagoId: string): Promise<Buffer> {
    const p = await this.datos(pagoId);
    if (!p?.reciboNumero || !p.fechaAcreditacion)
      throw new Error(`Pago de venta sin recibo: ${pagoId}`);
    const { obra } = p.venta;
    const html = plantillaRecibo({
      numero: p.reciboNumero,
      emitidoEn: p.reciboEmitidoEn ?? p.revisadoEn ?? p.createdAt,
      cliente: nombreCliente(p.venta.cliente),
      obra: [obra.nombre, obra.presupuesto.direccion]
        .filter(Boolean)
        .join(' — '),
      concepto: conceptoRecibo(
        p.venta.lineas.map((l) => l.descripcion).join(', '),
      ),
      monto: monto(p.monto),
      moneda: 'ARS',
      medio: p.medio,
      fechaAcreditacion: p.fechaAcreditacion,
      ...(await this.documentos.firmante()),
    });
    return Buffer.from(await this.generador.generar(html));
  }

  /** Archiva el PDF del recibo; idempotente. */
  @OnOutboxMessage(EVENTOS_CATALOGO_ESTUDIO.pagoValidado, {
    consumer: 'catalogo-estudio-recibos',
  })
  async alValidar({ pagoId }: EventoPagoVenta): Promise<void> {
    const p = await this.datos(pagoId);
    if (!p?.reciboNumero || p.reciboPdfKey) return;
    const archivo = await this.archivos.registrar({
      entidad: ENTIDAD_RECIBO_VENTA,
      entidadId: p.venta.obra.id,
      nombre: `${p.reciboNumero}.pdf`,
      mime: 'application/pdf',
      contenido: await this.renderizar(pagoId),
      subidoPorId: p.revisadoPor ?? p.subidoPor,
    });
    await this.prisma.pagoVenta.update({
      where: { id: pagoId },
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
