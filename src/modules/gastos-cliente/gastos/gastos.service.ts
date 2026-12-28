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
  AccesoGastosCliente,
  esUuid,
  exigirArquitecta,
  exigirFechaPasada,
  type Tx,
} from '../acceso.js';
import { exigirTicket } from '../archivos/registro.js';
import { transicionGasto, transicionSolicitud } from '../dominio/estados.js';
import { superaUmbral, umbralDe } from '../dominio/parametros.js';
import type { Decision, NuevoGasto, Rechazo } from '../esquemas.js';
import {
  claveCuenta,
  EVENTOS_GASTOS_CLIENTE,
  type EventoGastoPorAceptar,
  type EventoRespuestaCliente,
} from '../eventos.js';
import { ParametrosGastosCliente } from '../parametros.js';
import {
  bloquearCuenta,
  bloquearGasto,
  bloquearObraCompartida,
  bloquearSolicitud,
  exigir,
  exigirObraConMovimiento,
  reimputar,
  resumenEnTx,
} from '../transiciones.js';
import {
  type GastoConDetalle,
  gastoVista,
  INCLUDE_GASTO,
  monto,
  type ResumenVista,
  ticketDe,
} from '../vistas.js';

/**
 * Gastos del cliente (RF-2, RF-4; plan §6.4): la Arquitecta carga con o sin
 * ticket; el titular o un contacto Completo acepta o rechaza los que no lo
 * tienen; el ticket se descarga con el alcance de la obra.
 */
@Injectable()
export class GastosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly archivos: ArchivosService,
    private readonly acceso: AccesoGastosCliente,
    private readonly parametros: ParametrosGastosCliente,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  private get pct() {
    return this.parametros.reposicionPct;
  }

  private async publicar(
    tx: Tx,
    gastoId: string,
    resumen?: ResumenVista,
  ): Promise<{ gasto: ReturnType<typeof gastoVista>; resumen: ResumenVista }> {
    const g = await tx.gastoCliente.findUniqueOrThrow({
      where: { id: gastoId },
      include: INCLUDE_GASTO,
    });
    return {
      gasto: gastoVista(g),
      resumen: resumen ?? (await resumenEnTx(tx, g.cuentaId, this.pct)),
    };
  }

  /**
   * Plan §6.4, paso a paso, en una transacción: obra abierta (H11), cuenta
   * bloqueada, solicitud aprobada y sin usar o, sin solicitud, monto que no
   * supere el umbral (CA-3.1); con ticket queda Cargado (CA-2.2), sin ticket
   * Pendiente de aceptación (CA-2.3, H2); reimputa y audita. Idempotente.
   */
  async cargar(
    u: UsuarioActual,
    cuentaId: string,
    g: NuevoGasto,
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    exigirFechaPasada(g.fecha, this.reloj);
    const cuenta = await this.acceso.cuenta(cuentaId);
    const pedido = {
      cuentaId,
      concepto: g.concepto,
      proveedor: g.proveedor,
      monto: monto(g.monto),
      fecha: g.fecha,
      aNombreDe: g.aNombreDe,
      ticketId: g.ticketId ?? null,
      solicitudId: g.solicitudId ?? null,
    };
    const r = await altaIdempotente({
      id: g.id,
      buscar: (id) =>
        this.prisma.gastoCliente.findUnique({
          where: { id },
          include: INCLUDE_GASTO,
        }),
      igual: (x: GastoConDetalle) =>
        mismoCuerpo(pedido, {
          cuentaId: x.cuentaId,
          concepto: x.concepto,
          proveedor: x.proveedor,
          monto: monto(x.monto),
          fecha: aDia(x.fecha),
          aNombreDe: x.aNombreDe,
          ticketId: x.ticketArchivoId,
          solicitudId: x.solicitudId,
        }),
      publicar: (x) => this.publicar(this.prisma, x.id),
      crear: () =>
        this.prisma.$transaction(async (tx) => {
          // 1. Obra FOR SHARE y abierta (H11); cuenta FOR UPDATE.
          exigirObraConMovimiento(
            await bloquearObraCompartida(tx, cuenta.obraId),
          );
          const c = await bloquearCuenta(tx, cuentaId);
          // 2. Solicitud aprobada y sin usar, o el umbral (CA-3.1, CA-3.2).
          if (g.solicitudId) {
            const s = await bloquearSolicitud(tx, g.solicitudId).catch(
              () => null,
            );
            if (!s || s.cuentaId !== cuentaId || !transicionSolicitudUsable(s))
              throw new ErrorNegocio('SOLICITUD_GASTO_INVALIDA');
          } else {
            const umbral = umbralDe(
              c,
              this.parametros.umbralPorDefecto(c.moneda),
            );
            if (superaUmbral(pedido.monto, umbral))
              throw new ErrorNegocio('APROBACION_PREVIA_REQUERIDA', undefined, {
                detalle: { umbral, moneda: c.moneda },
              });
          }
          // 3. Ticket de esa obra, de quien carga y sin usar (CA-2.1).
          if (g.ticketId) await exigirTicket(tx, cuenta.obraId, g.ticketId, u);
          const antes = (await resumenEnTx(tx, cuentaId, this.pct)).saldo;
          const ahora = this.reloj.ahora();
          const pendiente = !g.ticketId;
          const nuevo = await tx.gastoCliente.create({
            data: {
              id: g.id,
              cuentaId,
              origen: 'MANUAL',
              solicitudId: pedido.solicitudId,
              concepto: pedido.concepto,
              proveedor: pedido.proveedor,
              monto: pedido.monto,
              fecha: aFecha(g.fecha),
              aNombreDe: g.aNombreDe,
              ticketArchivoId: pedido.ticketId,
              estado: pendiente ? 'PENDIENTE_ACEPTACION' : 'CARGADO',
              computableEn: pendiente ? null : ahora,
              cargadoPor: u.id,
            },
          });
          // 4. Imputación y aviso de reposición (H5, CA-5.2).
          const resumen = await reimputar(tx, c, this.outbox, {
            antes,
            pct: this.pct,
            ahora,
          });
          if (pendiente)
            await this.outbox.add(tx, {
              topic: EVENTOS_GASTOS_CLIENTE.gastoPorAceptar,
              key: claveCuenta(cuentaId),
              payload: { gastoId: nuevo.id } satisfies EventoGastoPorAceptar,
            });
          await this.auditoria.registrar(
            {
              accion: 'GASTOS_CLIENTE_GASTO_CARGADO',
              usuarioId: u.id,
              contexto,
              entidad: 'gasto-cliente',
              entidadId: nuevo.id,
              obraId: cuenta.obraId,
              detalle: {
                cuentaId,
                origen: 'MANUAL',
                moneda: c.moneda,
                monto: pedido.monto,
                fecha: g.fecha,
                estado: nuevo.estado,
                ticketId: pedido.ticketId,
                solicitudId: pedido.solicitudId,
              },
            },
            tx,
          );
          return this.publicar(tx, nuevo.id, resumen);
        }),
    });
    if (!r.existente) this.outbox.notify();
    return r;
  }

  /** CA-2.3, CA-4.2: Pendiente de aceptación → Aceptado; empieza a sumar. */
  aceptar(
    u: UsuarioActual,
    id: string,
    d: Decision,
    contexto?: ContextoPeticion,
  ) {
    return this.responder(u, id, 'ACEPTAR', d, contexto);
  }

  /** CA-2.5: Pendiente de aceptación → Rechazado, con motivo; final, no suma. */
  rechazar(
    u: UsuarioActual,
    id: string,
    d: Rechazo,
    contexto?: ContextoPeticion,
  ) {
    return this.responder(u, id, 'RECHAZAR', d, contexto);
  }

  private async responder(
    u: UsuarioActual,
    id: string,
    accion: 'ACEPTAR' | 'RECHAZAR',
    d: { version: number; motivo?: string },
    contexto?: ContextoPeticion,
  ) {
    const g = esUuid(id)
      ? await this.prisma.gastoCliente.findUnique({
          where: { id },
          select: { cuenta: { select: { id: true, obraId: true } } },
        })
      : null;
    if (!g) throw new ErrorNegocio('NO_ENCONTRADO');
    const obra = await this.acceso.obraConCuentas(u, g.cuenta.obraId);
    await this.acceso.exigirClienteQueDecide(u, obra.clienteId);
    const r = await this.prisma.$transaction(async (tx) => {
      exigirObraConMovimiento(await bloquearObraCompartida(tx, obra.id));
      const c = await bloquearCuenta(tx, g.cuenta.id);
      const antes = (await resumenEnTx(tx, c.id, this.pct)).saldo;
      const actual = await bloquearGasto(tx, id, d.version);
      const a = exigir(
        transicionGasto(actual.estado, accion, 'CLI'),
        accion === 'ACEPTAR' ? 'aceptar el gasto' : 'rechazar el gasto',
      );
      const ahora = this.reloj.ahora();
      await tx.gastoCliente.update({
        where: { id },
        data:
          accion === 'ACEPTAR'
            ? {
                estado: a,
                aceptadoPor: u.id,
                aceptadoEn: ahora,
                computableEn: ahora,
                version: { increment: 1 },
              }
            : {
                estado: a,
                rechazadoPor: u.id,
                rechazadoEn: ahora,
                motivoRechazo: d.motivo ?? null,
                version: { increment: 1 },
              },
      });
      const resumen = await reimputar(tx, c, this.outbox, {
        antes,
        pct: this.pct,
        ahora,
      });
      await this.auditoria.registrar(
        {
          accion:
            accion === 'ACEPTAR'
              ? 'GASTOS_CLIENTE_GASTO_ACEPTADO'
              : 'GASTOS_CLIENTE_GASTO_RECHAZADO',
          usuarioId: u.id,
          contexto,
          entidad: 'gasto-cliente',
          entidadId: id,
          obraId: obra.id,
          detalle: {
            cuentaId: c.id,
            monto: monto(actual.monto),
            antes: actual.estado,
            despues: a,
            motivo: d.motivo ?? null,
          },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_GASTOS_CLIENTE.respuestaCliente,
        key: claveCuenta(c.id),
        payload: { tipo: 'GASTO', id } satisfies EventoRespuestaCliente,
      });
      return this.publicar(tx, id, resumen);
    });
    this.outbox.notify();
    return r;
  }

  /** El ticket del gasto o, si es de una compra, el comprobante vigente de la compra (H14). */
  async ticket(u: UsuarioActual, id: string, miniatura: boolean) {
    const g = esUuid(id)
      ? await this.prisma.gastoCliente.findUnique({
          where: { id },
          include: { ...INCLUDE_GASTO, cuenta: { select: { obraId: true } } },
        })
      : null;
    if (!g) throw new ErrorNegocio('NO_ENCONTRADO');
    await this.acceso.obraConCuentas(u, g.cuenta.obraId);
    const archivoId = ticketDe(g);
    if (!archivoId)
      throw new ErrorNegocio('NO_ENCONTRADO', 'El gasto no tiene ticket');
    return this.archivos.abrir(archivoId, miniatura);
  }
}

/** Una solicitud sirve una sola vez, aprobada (dominio: USAR). */
const transicionSolicitudUsable = (s: {
  estado: Parameters<typeof transicionSolicitud>[0];
  gasto: { id: string } | null;
}) =>
  transicionSolicitud(s.estado, 'USAR', 'ARQ', { usada: s.gasto !== null }).ok;
