import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { aDia, aFecha } from '../../cronograma/dias.js';
import {
  esUuid,
  exigirArquitecta,
  exigirFechaPasada,
  exigirLectura,
  exigirResponsable,
  type Tx,
} from '../acceso.js';
import { exigirRecibo } from '../archivos/registro.js';
import { saldoTras, superaSaldo } from '../dominio/saldo.js';
import { type AccionGasto, transicion } from '../dominio/estados.js';
import type { AprobacionGasto, NuevoGasto, RechazoGasto } from '../esquemas.js';
import {
  claveFondo,
  EVENTOS_CAJA_CHICA,
  type EventoGastoRechazado,
} from '../eventos.js';
import {
  bloquearFondo,
  bloquearGasto,
  bloquearObraCompartida,
  exigir,
  exigirObraConCarga,
} from '../transiciones.js';
import {
  type GastoConDetalle,
  gastoVista,
  INCLUDE_GASTO,
  INCLUDE_MOVIMIENTOS,
  persona,
  pesos,
  resumenDe,
} from '../vistas.js';

const resumenDelFondo = async (tx: Tx, fondoId: string) =>
  resumenDe(
    await tx.fondoCajaChica.findUniqueOrThrow({
      where: { id: fondoId },
      include: INCLUDE_MOVIMIENTOS,
    }),
  );

/**
 * Gastos de caja chica (RF-2, RF-3; plan §6.2): carga del responsable con
 * recibo, aprobación y rechazo de la Arquitecta, pendientes y recibo.
 */
@Injectable()
export class GastosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly archivos: ArchivosService,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /** CA-2.1–CA-2.4, H1. Idempotente por `id`. */
  async cargar(
    u: UsuarioActual,
    fondoId: string,
    g: NuevoGasto,
    contexto?: ContextoPeticion,
  ) {
    exigirFechaPasada(g.fecha, this.reloj);
    const fondo = await this.prisma.fondoCajaChica.findUnique({
      where: { id: fondoId },
      select: { id: true, obraId: true, responsableId: true },
    });
    if (!fondo) throw new ErrorNegocio('NO_ENCONTRADO');
    // T018 (R4): el reintento sin conexión de quien ya cargó este gasto
    // recibe el gasto aunque el fondo haya cambiado de responsable (Const. VI).
    const yaCargado =
      g.id &&
      (await this.prisma.gastoCajaChica.findFirst({
        where: { id: g.id, fondoId, cargadoPor: u.id },
        select: { id: true },
      }));
    if (!yaCargado) exigirResponsable(u, fondo);
    const pedido = {
      fondoId,
      concepto: g.concepto,
      monto: pesos(g.monto),
      fecha: g.fecha,
      proveedor: g.proveedor,
      reciboId: g.reciboId,
    };
    const publicar = async (r: GastoConDetalle, tx: Tx = this.prisma) => ({
      gasto: gastoVista(r),
      resumen: await resumenDelFondo(tx, r.fondoId),
    });
    return altaIdempotente({
      id: g.id,
      buscar: (id) =>
        this.prisma.gastoCajaChica.findUnique({
          where: { id },
          include: INCLUDE_GASTO,
        }),
      igual: (r: GastoConDetalle) =>
        mismoCuerpo(pedido, {
          fondoId: r.fondoId,
          concepto: r.concepto,
          monto: pesos(r.monto),
          fecha: aDia(r.fecha),
          proveedor: r.proveedor,
          reciboId: r.reciboArchivoId,
        }),
      publicar: (r) => publicar(r),
      crear: () =>
        this.prisma.$transaction(async (tx) => {
          // 1. Obra FOR SHARE con carga (CA-2.4); 2. fondo FOR UPDATE y responsable (H1).
          exigirObraConCarga(await bloquearObraCompartida(tx, fondo.obraId));
          exigirResponsable(u, await bloquearFondo(tx, fondoId));
          // 3. Recibo de esa obra, de quien carga y sin usar (regla 1).
          await exigirRecibo(tx, fondo.obraId, g.reciboId, u);
          // 4. Saldo con el fondo bloqueado: la advertencia es exacta (CA-2.3).
          const { saldo } = await resumenDelFondo(tx, fondoId);
          const r = await tx.gastoCajaChica.create({
            data: {
              id: g.id,
              fondoId,
              concepto: g.concepto,
              monto: pedido.monto,
              fecha: aFecha(g.fecha),
              proveedor: g.proveedor,
              reciboArchivoId: g.reciboId,
              saldoTrasCarga: saldoTras(saldo, pedido.monto),
              cargadoPor: u.id,
            },
            include: INCLUDE_GASTO,
          });
          await this.auditoria.registrar(
            {
              accion: 'CAJA_CHICA_GASTO_CARGADO',
              usuarioId: u.id,
              contexto,
              entidad: 'gasto-caja-chica',
              entidadId: r.id,
              obraId: fondo.obraId,
              detalle: {
                fondoId,
                monto: pedido.monto,
                fecha: g.fecha,
                reciboId: g.reciboId,
                saldoTrasCarga: pesos(r.saldoTrasCarga),
              },
            },
            tx,
          );
          return publicar(r, tx);
        }),
    });
  }

  /** CA-3.1, H2: motivo opcional; en cualquier estado de la obra (CA-3.3). */
  aprobar(
    u: UsuarioActual,
    gastoId: string,
    a: AprobacionGasto,
    contexto?: ContextoPeticion,
  ) {
    return this.revisar(u, gastoId, 'APROBAR', a, contexto);
  }

  /** CA-3.1, CA-3.2: motivo obligatorio; email al responsable (H8). */
  rechazar(
    u: UsuarioActual,
    gastoId: string,
    r: RechazoGasto,
    contexto?: ContextoPeticion,
  ) {
    return this.revisar(u, gastoId, 'RECHAZAR', r, contexto);
  }

  private async revisar(
    u: UsuarioActual,
    gastoId: string,
    accion: Extract<AccionGasto, 'APROBAR' | 'RECHAZAR'>,
    c: { version: number; motivo?: string },
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    const r = await this.prisma.$transaction(async (tx) => {
      const g = await bloquearGasto(tx, gastoId, c.version);
      const a = exigir(
        transicion(g.estado, accion, 'ARQ'),
        accion === 'APROBAR' ? 'aprobar el gasto' : 'rechazar el gasto',
      );
      const nuevo = await tx.gastoCajaChica.update({
        where: { id: gastoId },
        data: {
          estado: a,
          revisadoPor: u.id,
          revisadoEn: this.reloj.ahora(),
          motivo: c.motivo ?? null,
          version: { increment: 1 },
        },
        include: { ...INCLUDE_GASTO, fondo: { select: { obraId: true } } },
      });
      await this.auditoria.registrar(
        {
          accion:
            accion === 'APROBAR'
              ? 'CAJA_CHICA_GASTO_APROBADO'
              : 'CAJA_CHICA_GASTO_RECHAZADO',
          usuarioId: u.id,
          contexto,
          entidad: 'gasto-caja-chica',
          entidadId: gastoId,
          obraId: nuevo.fondo.obraId,
          detalle: {
            fondoId: g.fondoId,
            monto: pesos(g.monto),
            antes: g.estado,
            despues: a,
            motivo: c.motivo ?? null,
          },
        },
        tx,
      );
      if (accion === 'RECHAZAR')
        await this.outbox.add(tx, {
          topic: EVENTOS_CAJA_CHICA.gastoRechazado,
          key: claveFondo(g.fondoId),
          payload: { gastoId } satisfies EventoGastoRechazado,
        });
      return nuevo;
    });
    if (accion === 'RECHAZAR') this.outbox.notify();
    return gastoVista(r);
  }

  /**
   * CA-2.2, CA-4.1: por obra, los Cargado para la Arquitecta y los Aprobado
   * por reintegrar para Administración; el resto recibe [].
   */
  async pendientes(u: UsuarioActual) {
    const estado =
      u.perfil === 'ARQUITECTA'
        ? 'CARGADO'
        : u.perfil === 'ADMINISTRACION'
          ? 'APROBADO'
          : null;
    if (!estado) return [];
    const fondos = await this.prisma.fondoCajaChica.findMany({
      where: { gastos: { some: { estado } } },
      include: {
        obra: { select: { id: true, nombre: true } },
        ...INCLUDE_MOVIMIENTOS,
      },
    });
    const gastos = await this.prisma.gastoCajaChica.findMany({
      where: { estado, fondoId: { in: fondos.map((f) => f.id) } },
      include: {
        cargador: { select: { id: true, nombre: true, apellido: true } },
      },
      orderBy: [{ fecha: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    return fondos
      .sort(
        (x, y) =>
          x.obra.nombre.localeCompare(y.obra.nombre) ||
          x.obra.id.localeCompare(y.obra.id),
      )
      .map((f) => ({
        obra: { id: f.obra.id, nombre: f.obra.nombre },
        fondoId: f.id,
        saldo: resumenDe(f).saldo,
        gastos: gastos
          .filter((g) => g.fondoId === f.id)
          .map((g) => ({
            id: g.id,
            concepto: g.concepto,
            monto: pesos(g.monto),
            fecha: aDia(g.fecha),
            proveedor: g.proveedor,
            superaSaldo: superaSaldo(g.saldoTrasCarga),
            saldoTrasCarga: pesos(g.saldoTrasCarga),
            cargadoPor: persona(g.cargador),
            version: g.version,
          })),
      }));
  }

  /** Recibo del gasto (o su miniatura), con el alcance del fondo. */
  async recibo(u: UsuarioActual, gastoId: string, miniatura: boolean) {
    const g = esUuid(gastoId)
      ? await this.prisma.gastoCajaChica.findUnique({
          where: { id: gastoId },
          include: { fondo: { select: { responsableId: true } } },
        })
      : null;
    if (!g) throw new ErrorNegocio('NO_ENCONTRADO');
    exigirLectura(u, g.fondo);
    return this.archivos.abrir(g.reciboArchivoId, miniatura);
  }
}
