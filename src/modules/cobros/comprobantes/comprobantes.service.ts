import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage, Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import {
  NOTIFICADOR,
  type NotificadorPort,
  RELOJ,
  type RelojPort,
} from '../../../common/puertos.js';
import type { EstadoCuota, Prisma } from '../../../generated/prisma/client.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import { RegistroPagos } from '../pagos/registro.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { tipoReal } from '../../archivos/tipos.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { AccesoCobros } from '../acceso.js';
import { puede, siguiente } from '../cuotas/estados.js';
import { hoyEnArgentina } from '../disparadores/fechas.js';
import { EVENTOS_COBROS } from '../eventos.js';
import {
  CAMPOS_NOMBRE_CLIENTE,
  nombreCliente,
  vistaComprobante,
  vistaCuota,
  vistaPago,
  vistaRecibo,
  vistaClienteEnLista,
} from '../vistas.js';
import type { Filtro, Subida, Validacion } from './esquemas.js';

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
    private readonly pagos: RegistroPagos,
    private readonly auditoria: AuditoriaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  private esCliente = (u: UsuarioActual) =>
    u.perfil === 'CLIENTE' || u.perfil === 'CONTACTO';

  /** Cuota bloqueada para el resto de la transacción. */
  private async bloquear(tx: Tx, cuotaId: string) {
    const [fila] = await tx.$queryRaw<
      { estado: EstadoCuota; version: number }[]
    >`SELECT estado, version FROM cuotas WHERE id = ${cuotaId}::uuid FOR UPDATE`;
    if (!fila) throw new ErrorNegocio('NO_ENCONTRADO');
    return fila;
  }

  /** CA-2.1: los comprobantes con su cliente, obra y cuota; el cliente, solo los suyos. */
  async listar(u: UsuarioActual, f: Filtro) {
    const propias = this.esCliente(u)
      ? await this.acceso.propias(u)
      : undefined;
    const filas = await this.prisma.comprobante.findMany({
      where: {
        estado: f.estado,
        cuotaId: f.cuotaId,
        ...(propias && {
          cuota: { presupuesto: { clienteId: { in: propias } } },
        }),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 500,
      include: {
        cuota: {
          include: {
            presupuesto: {
              select: {
                id: true,
                numero: true,
                version: true,
                objeto: true,
                cliente: { select: CAMPOS_NOMBRE_CLIENTE },
              },
            },
          },
        },
      },
    });
    return filas.map(({ cuota, ...c }) => ({
      ...vistaComprobante(c),
      cuota: vistaCuota(cuota),
      presupuesto: {
        id: cuota.presupuesto.id,
        codigo: `${cuota.presupuesto.numero}-v${cuota.presupuesto.version}`,
        objeto: cuota.presupuesto.objeto,
      },
      cliente: vistaClienteEnLista(cuota.presupuesto.cliente),
    }));
  }

  /** El archivo del comprobante para el visor (CA-2.1), con el mismo alcance. */
  async archivo(u: UsuarioActual, comprobanteId: string) {
    const c = await this.prisma.comprobante.findUnique({
      where: { id: comprobanteId },
      select: { cuotaId: true, archivoId: true },
    });
    if (!c) throw new ErrorNegocio('NO_ENCONTRADO');
    await this.acceso.cuota(u, c.cuotaId);
    return this.archivos.contenido(c.archivoId);
  }

  /**
   * CA-2.2 y CA-2.4: valida por lo recibido, que debe cubrir el total (sin
   * pagos parciales); registra el pago y emite el recibo. Bloqueo optimista
   * por la versión que se revisó; el reintento con el mismo id devuelve el
   * mismo pago.
   */
  async validar(u: UsuarioActual, cuotaId: string, v: Validacion) {
    const comprobanteIds = [...new Set(v.comprobantes)].sort();
    const publicar = async (pagoId: string) => {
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
    };
    return altaIdempotente({
      id: v.id,
      buscar: (id) => this.prisma.pago.findUnique({ where: { id } }),
      igual: (p) =>
        mismoCuerpo(
          {
            cuotaId,
            monto: Number(v.montoRecibido).toFixed(2),
            fecha: v.fechaAcreditacion,
            comprobanteIds,
          },
          {
            cuotaId: p.cuotaId,
            monto: p.monto.toFixed(2),
            fecha: p.fechaAcreditacion.toISOString().slice(0, 10),
            comprobanteIds: [...p.comprobanteIds].sort(),
          },
        ),
      publicar: (p) => publicar(p.id),
      crear: async () => {
        const pagoId = await this.prisma.$transaction(async (tx) => {
          const fila = await this.bloquear(tx, cuotaId);
          if (fila.version !== v.version)
            throw new ErrorNegocio('CUOTA_MODIFICADA');
          siguiente(fila.estado, 'validar');
          const cuota = await tx.cuota.findUniqueOrThrow({
            where: { id: cuotaId },
          });
          const comps = await tx.comprobante.findMany({
            where: { id: { in: comprobanteIds }, cuotaId },
          });
          if (comps.length !== comprobanteIds.length)
            throw new ErrorNegocio(
              'VALIDACION',
              'Algún comprobante no es de esta cuota',
            );
          if (comps.some((c) => c.estado !== 'SUBIDO'))
            throw new ErrorNegocio('COMPROBANTE_YA_REVISADO');
          if (cuota.monto.greaterThan(v.montoRecibido))
            throw new ErrorNegocio('MONTO_INSUFICIENTE');
          const ahora = this.reloj.ahora();
          await tx.comprobante.updateMany({
            where: { id: { in: comprobanteIds } },
            data: {
              estado: 'VALIDADO',
              revisadoPorId: u.id,
              revisadoEn: ahora,
            },
          });
          const { pago, recibo } = await this.pagos.registrar(tx, {
            id: v.id,
            cuotaId,
            monto: v.montoRecibido,
            moneda: cuota.moneda,
            medio: 'TRANSFERENCIA',
            fechaAcreditacion: v.fechaAcreditacion,
            comprobanteIds,
            registradoPorId: u.id,
            ahora,
          });
          await this.auditoria.registrar(
            {
              accion: 'PAGO_VALIDADO',
              usuarioId: u.id,
              entidad: 'cuota',
              entidadId: cuotaId,
              obraId: cuota.obraId ?? undefined,
              detalle: {
                pagoId: pago.id,
                recibo: recibo.numero,
                monto: pago.monto.toFixed(2),
                moneda: pago.moneda,
                comprobantes: comprobanteIds,
              },
            },
            tx,
          );
          return pago.id;
        });
        this.outbox.notify();
        return publicar(pagoId);
      },
    });
  }

  /** CA-2.3: con motivo; si no queda otro por revisar, la cuota vuelve a Habilitada. */
  async rechazar(u: UsuarioActual, comprobanteId: string, motivo: string) {
    const actualizado = await this.prisma.$transaction(async (tx) => {
      const c = await tx.comprobante.findUnique({
        where: { id: comprobanteId },
      });
      if (!c) throw new ErrorNegocio('NO_ENCONTRADO');
      const fila = await this.bloquear(tx, c.cuotaId);
      const actual = await tx.comprobante.findUniqueOrThrow({
        where: { id: comprobanteId },
      });
      if (actual.estado !== 'SUBIDO')
        throw new ErrorNegocio('COMPROBANTE_YA_REVISADO');
      const hecho = await tx.comprobante.update({
        where: { id: comprobanteId },
        data: {
          estado: 'RECHAZADO',
          motivoRechazo: motivo,
          revisadoPorId: u.id,
          revisadoEn: this.reloj.ahora(),
        },
      });
      const pendientes = await tx.comprobante.count({
        where: { cuotaId: c.cuotaId, estado: 'SUBIDO' },
      });
      if (!pendientes && puede(fila.estado, 'rechazarTodo')) {
        // Si ya pasó el vencimiento vuelve a Vencida, no a Habilitada: sigue
        // entre los morosos y el barrido no repite el aviso de vencimiento.
        const { fechaPrevista, presupuestoId, obraId } =
          await tx.cuota.findUniqueOrThrow({
            where: { id: c.cuotaId },
            select: { fechaPrevista: true, presupuestoId: true, obraId: true },
          });
        const habilitada = siguiente(fila.estado, 'rechazarTodo');
        const vencida =
          fechaPrevista !== null &&
          fechaPrevista < hoyEnArgentina(this.reloj.ahora());
        // Si la obra se canceló mientras se revisaba, la cuota se anula
        // (N-017); no la de saldo por cancelación, que sigue cobrándose (T036).
        const cancelada =
          (await tx.obra.count({
            where: {
              estado: 'CANCELADA',
              OR: [{ presupuestoId }, ...(obraId ? [{ id: obraId }] : [])],
            },
          })) > 0 &&
          (await tx.liquidacionCancelacion.count({
            where: { cuotaId: c.cuotaId },
          })) === 0;
        await tx.cuota.update({
          where: { id: c.cuotaId },
          data: {
            estado: cancelada
              ? siguiente(habilitada, 'anular')
              : vencida
                ? siguiente(habilitada, 'vencer')
                : habilitada,
            version: { increment: 1 },
          },
        });
      }
      await this.auditoria.registrar(
        {
          accion: 'COMPROBANTE_RECHAZADO',
          usuarioId: u.id,
          entidad: 'comprobante',
          entidadId: comprobanteId,
          detalle: { cuotaId: c.cuotaId, motivo },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_COBROS.comprobanteRechazado,
        key: comprobanteId,
        payload: { comprobanteId } satisfies EventoComprobante,
      });
      return hecho;
    });
    this.outbox.notify();
    return vistaComprobante(actualizado);
  }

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

  /** CA-2.3: el cliente (quien lo subió) recibe el motivo. */
  @OnOutboxMessage(EVENTOS_COBROS.comprobanteRechazado, {
    consumer: 'cobros-avisos',
  })
  async avisarRechazado({ comprobanteId }: EventoComprobante): Promise<void> {
    const c = await this.prisma.comprobante.findUnique({
      where: { id: comprobanteId },
      include: {
        cuota: {
          include: {
            presupuesto: {
              select: {
                objeto: true,
                cliente: { select: { usuarioId: true } },
              },
            },
          },
        },
      },
    });
    if (!c) return;
    // A quien lo subió y, si fue un contacto, también al titular (H9).
    const ids = [
      ...new Set(
        [c.subidoPorId, c.cuota.presupuesto.cliente.usuarioId].filter(
          (x): x is string => !!x,
        ),
      ),
    ];
    const personas = await this.prisma.usuario.findMany({
      where: { id: { in: ids } },
      select: { email: true, nombre: true },
    });
    for (const quien of personas)
      await this.notificador.enviar({
        tipo: 'COMPROBANTE_RECHAZADO',
        para: quien.email,
        datos: {
          comprobanteId,
          cuotaId: c.cuotaId,
          nombre: quien.nombre,
          objeto: c.cuota.presupuesto.objeto,
          numero: c.cuota.numero,
          monto: c.montoDeclarado.toFixed(2),
          moneda: c.cuota.moneda,
          motivo: c.motivoRechazo,
        },
      });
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
              select: {
                objeto: true,
                cliente: { select: CAMPOS_NOMBRE_CLIENTE },
              },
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
          cliente: nombreCliente(comp.cuota.presupuesto.cliente),
          objeto: comp.cuota.presupuesto.objeto,
          numero: comp.cuota.numero,
          monto: comp.montoDeclarado.toFixed(2),
          moneda: comp.cuota.moneda,
        },
      });
  }
}
