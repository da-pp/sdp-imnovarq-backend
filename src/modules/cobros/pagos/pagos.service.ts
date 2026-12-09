import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { EstadoCuota, Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { tipoReal } from '../../archivos/tipos.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  type ArchivoSubido,
  TAMANO_MAXIMO_COMPROBANTE,
} from '../comprobantes/comprobantes.service.js';
import { siguiente } from '../cuotas/estados.js';
import { vistaCuota, vistaPago, vistaRecibo } from '../vistas.js';
import type { PagoManual } from './esquemas.js';
import { RegistroPagos } from './registro.js';

type Tx = Prisma.TransactionClient;

/** RF-4: pago en efectivo o transferencia cargado por Administración. */
@Injectable()
export class PagosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly registro: RegistroPagos,
    private readonly archivos: ArchivosService,
    private readonly auditoria: AuditoriaService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  async publicar(pagoId: string) {
    const pago = await this.prisma.pago.findUniqueOrThrow({
      where: { id: pagoId },
      include: {
        cuota: true,
        recibos: { orderBy: { createdAt: 'asc' }, take: 1 },
      },
    });
    return {
      cuota: vistaCuota(pago.cuota),
      pago: vistaPago(pago),
      recibo: vistaRecibo(pago.recibos[0]),
    };
  }

  /**
   * CA-4.1 y CA-4.2: la cuota define cliente, obra y moneda; el monto cubre
   * el total (sin pagos parciales) y el adjunto es el recibo firmado o el
   * comprobante. Queda validado, con recibo; el reintento con el mismo id
   * devuelve el mismo pago.
   */
  async registrar(
    u: UsuarioActual,
    d: PagoManual,
    adjunto: ArchivoSubido | undefined,
  ) {
    return altaIdempotente({
      id: d.id,
      buscar: (id) => this.prisma.pago.findUnique({ where: { id } }),
      igual: (p) =>
        mismoCuerpo(
          {
            cuotaId: d.cuotaId,
            monto: Number(d.monto).toFixed(2),
            moneda: d.moneda,
            medio: d.medio,
            fecha: d.fechaAcreditacion,
          },
          {
            cuotaId: p.cuotaId,
            monto: p.monto.toFixed(2),
            moneda: p.moneda,
            medio: p.medio,
            fecha: p.fechaAcreditacion.toISOString().slice(0, 10),
          },
        ),
      publicar: (p) => this.publicar(p.id),
      crear: async () => {
        const cuota = await this.prisma.cuota.findUnique({
          where: { id: d.cuotaId },
        });
        if (!cuota) throw new ErrorNegocio('NO_ENCONTRADO');
        siguiente(cuota.estado, 'registrarPago');
        if (cuota.moneda !== d.moneda)
          throw new ErrorNegocio(
            'VALIDACION',
            `La cuota se cobra en ${cuota.moneda}`,
          );
        if (cuota.monto.greaterThan(d.monto))
          throw new ErrorNegocio('MONTO_INSUFICIENTE');
        const mime = adjunto ? tipoReal(adjunto.buffer) : null;
        if (
          !adjunto ||
          !mime ||
          adjunto.buffer.length > TAMANO_MAXIMO_COMPROBANTE
        )
          throw new ErrorNegocio('ARCHIVO_INVALIDO');
        const archivo = await this.archivos.registrar({
          entidad: 'cuota',
          entidadId: d.cuotaId,
          nombre: adjunto.originalname || 'adjunto',
          mime,
          contenido: adjunto.buffer,
          subidoPorId: u.id,
        });
        const pagoId = await this.prisma.$transaction(async (tx) => {
          const [fila] = await tx.$queryRaw<{ estado: EstadoCuota }[]>`
            SELECT estado FROM cuotas WHERE id = ${d.cuotaId}::uuid FOR UPDATE`;
          siguiente(fila.estado, 'registrarPago');
          const { pago, recibo } = await this.registro.registrar(tx, {
            id: d.id,
            cuotaId: d.cuotaId,
            monto: d.monto,
            moneda: d.moneda,
            medio: d.medio,
            fechaAcreditacion: d.fechaAcreditacion,
            adjuntoId: archivo.id,
            registradoPorId: u.id,
            ahora: this.reloj.ahora(),
          });
          await this.auditoria.registrar(
            {
              accion: 'PAGO_MANUAL',
              usuarioId: u.id,
              entidad: 'cuota',
              entidadId: d.cuotaId,
              obraId: cuota.obraId ?? undefined,
              detalle: {
                pagoId: pago.id,
                recibo: recibo.numero,
                medio: d.medio,
                monto: pago.monto.toFixed(2),
                moneda: pago.moneda,
              },
            },
            tx,
          );
          return pago.id;
        });
        this.outbox.notify();
        return this.publicar(pagoId);
      },
    });
  }
}
