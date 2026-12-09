import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage, Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { NOTIFICADOR, type NotificadorPort } from '../../../common/puertos.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { tipoReal } from '../../archivos/tipos.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoCobros } from '../acceso.js';
import { puede, siguiente } from '../cuotas/estados.js';
import { EVENTOS_COBROS } from '../eventos.js';
import { vistaComprobante, vistaCuota } from '../vistas.js';
import type { Subida } from './esquemas.js';

type Tx = Prisma.TransactionClient;

export const TAMANO_MAXIMO_COMPROBANTE = 10 * 1024 * 1024;

export type ArchivoSubido = {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
};

type EventoComprobante = { comprobanteId: string };

/** Comprobantes del cliente (RF-1) y su revisión por Administración (RF-2). */
@Injectable()
export class ComprobantesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly acceso: AccesoCobros,
    private readonly archivos: ArchivosService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  /** CA-1.1: la cuota y las cuentas activas del estudio en su moneda. */
  async datosTransferencia(u: UsuarioActual, cuotaId: string) {
    const c = await this.acceso.cuota(u, cuotaId);
    const cuentas = await this.prisma.cuentaBancariaEstudio.findMany({
      where: { moneda: c.moneda, activa: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        banco: true,
        titular: true,
        cuit: true,
        cbu: true,
        alias: true,
      },
    });
    return { cuota: vistaCuota(c), cuentas };
  }

  /**
   * CA-1.2 a CA-1.4: un comprobante por transferencia (sin pagos parciales,
   * D-008); la cuota queda en validación y se avisa a Administración.
   */
  async subir(
    u: UsuarioActual,
    cuotaId: string,
    datos: Subida,
    archivo: ArchivoSubido | undefined,
  ) {
    const c = await this.acceso.cuota(u, cuotaId);
    await this.acceso.exigirTitularOCompleto(u, c.presupuesto.clienteId);
    if (!puede(c.estado, 'subirComprobante'))
      siguiente(c.estado, 'subirComprobante');
    const mime = archivo ? tipoReal(archivo.buffer) : null;
    if (!archivo || !mime || archivo.buffer.length > TAMANO_MAXIMO_COMPROBANTE)
      throw new ErrorNegocio('ARCHIVO_INVALIDO');

    const guardado = await this.archivos.registrar({
      entidad: 'cuota',
      entidadId: cuotaId,
      nombre: archivo.originalname || 'comprobante',
      mime,
      contenido: archivo.buffer,
      subidoPorId: u.id,
    });
    const comprobante = await this.prisma.$transaction(async (tx) => {
      const [fila] = await tx.$queryRaw<{ estado: string }[]>`
        SELECT estado::text FROM cuotas WHERE id = ${cuotaId}::uuid FOR UPDATE`;
      const estado = siguiente(
        fila.estado as typeof c.estado,
        'subirComprobante',
      );
      const nuevo = await tx.comprobante.create({
        data: {
          cuotaId,
          subidoPorId: u.id,
          montoDeclarado: datos.monto,
          fecha: new Date(`${datos.fecha}T00:00:00Z`),
          archivoId: guardado.id,
        },
      });
      await tx.cuota.update({
        where: { id: cuotaId },
        data: { estado, version: { increment: 1 } },
      });
      await this.outbox.add(tx, {
        topic: EVENTOS_COBROS.comprobanteSubido,
        key: nuevo.id,
        payload: { comprobanteId: nuevo.id } satisfies EventoComprobante,
      });
      return nuevo;
    });
    this.outbox.notify();
    return vistaComprobante(comprobante);
  }

  /** CA-1.3: aviso por email a cada persona de Administración (la app, con la 018). */
  @OnOutboxMessage(EVENTOS_COBROS.comprobanteSubido, {
    consumer: 'cobros-avisos',
  })
  async avisarSubido({ comprobanteId }: EventoComprobante): Promise<void> {
    const comp = await this.prisma.comprobante.findUnique({
      where: { id: comprobanteId },
      include: {
        cuota: {
          include: {
            presupuesto: {
              select: { objeto: true, cliente: { select: { nombre: true } } },
            },
          },
        },
      },
    });
    if (!comp) return;
    const admins = await this.prisma.usuario.findMany({
      where: { perfil: 'ADMINISTRACION', estado: 'ACTIVA' },
      select: { email: true },
    });
    for (const a of admins)
      await this.notificador.enviar({
        tipo: 'COMPROBANTE_SUBIDO',
        para: a.email,
        datos: {
          comprobanteId,
          cuotaId: comp.cuotaId,
          cliente: comp.cuota.presupuesto.cliente.nombre,
          objeto: comp.cuota.presupuesto.objeto,
          numero: comp.cuota.numero,
          monto: comp.montoDeclarado.toFixed(2),
          moneda: comp.cuota.moneda,
        },
      });
  }
}
