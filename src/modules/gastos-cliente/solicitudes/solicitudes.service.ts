import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import {
  AccesoGastosCliente,
  esUuid,
  exigirArquitecta,
  type Tx,
} from '../acceso.js';
import { transicionSolicitud } from '../dominio/estados.js';
import type { Decision, NuevaSolicitud, Rechazo } from '../esquemas.js';
import {
  claveCuenta,
  EVENTOS_GASTOS_CLIENTE,
  type EventoRespuestaCliente,
  type EventoSolicitudEnviada,
} from '../eventos.js';
import { ParametrosGastosCliente } from '../parametros.js';
import {
  bloquearCuenta,
  bloquearObraCompartida,
  bloquearSolicitud,
  exigir,
  exigirObraConMovimiento,
  resumenEnTx,
} from '../transiciones.js';
import {
  INCLUDE_SOLICITUD,
  monto,
  type SolicitudConDetalle,
  solicitudVista,
} from '../vistas.js';

/**
 * Solicitudes de aprobación previa (RF-3; plan §6.3): la Arquitecta las envía
 * y el titular o un contacto Completo las aprueba o rechaza con motivo.
 */
@Injectable()
export class SolicitudesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly acceso: AccesoGastosCliente,
    private readonly parametros: ParametrosGastosCliente,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  private publicar = async (s: SolicitudConDetalle, tx: Tx = this.prisma) => ({
    solicitud: solicitudVista(s),
    resumen: await resumenEnTx(tx, s.cuentaId, this.parametros.reposicionPct),
  });

  /** CA-3.1, H3: queda Por aprobar; se puede pedir aunque no supere el umbral. Idempotente. */
  async enviar(
    u: UsuarioActual,
    cuentaId: string,
    s: NuevaSolicitud,
    contexto?: ContextoPeticion,
  ) {
    exigirArquitecta(u);
    const cuenta = await this.acceso.cuenta(cuentaId);
    const pedido = {
      cuentaId,
      concepto: s.concepto,
      montoEstimado: monto(s.montoEstimado),
      proveedor: s.proveedor ?? null,
      nota: s.nota ?? null,
    };
    const r = await altaIdempotente({
      id: s.id,
      buscar: (id) =>
        this.prisma.solicitudGastoCliente.findUnique({
          where: { id },
          include: INCLUDE_SOLICITUD,
        }),
      igual: (x: SolicitudConDetalle) =>
        mismoCuerpo(pedido, {
          cuentaId: x.cuentaId,
          concepto: x.concepto,
          montoEstimado: monto(x.montoEstimado),
          proveedor: x.proveedor,
          nota: x.nota,
        }),
      publicar: (x) => this.publicar(x),
      crear: () =>
        this.prisma.$transaction(async (tx) => {
          exigirObraConMovimiento(
            await bloquearObraCompartida(tx, cuenta.obraId),
          );
          await bloquearCuenta(tx, cuentaId);
          const nueva = await tx.solicitudGastoCliente.create({
            data: { id: s.id, ...pedido, solicitadaPor: u.id },
            include: INCLUDE_SOLICITUD,
          });
          await this.auditoria.registrar(
            {
              accion: 'GASTOS_CLIENTE_SOLICITUD_ENVIADA',
              usuarioId: u.id,
              contexto,
              entidad: 'solicitud-gasto-cliente',
              entidadId: nueva.id,
              obraId: cuenta.obraId,
              detalle: {
                cuentaId,
                moneda: cuenta.moneda,
                concepto: pedido.concepto,
                montoEstimado: pedido.montoEstimado,
              },
            },
            tx,
          );
          await this.outbox.add(tx, {
            topic: EVENTOS_GASTOS_CLIENTE.solicitudEnviada,
            key: claveCuenta(cuentaId),
            payload: { solicitudId: nueva.id } satisfies EventoSolicitudEnviada,
          });
          return this.publicar(nueva, tx);
        }),
    });
    if (!r.existente) this.outbox.notify();
    return r;
  }

  /** CA-4.2: Por aprobar → Aprobada, por el titular o un contacto Completo. */
  aprobar(
    u: UsuarioActual,
    id: string,
    d: Decision,
    contexto?: ContextoPeticion,
  ) {
    return this.responder(u, id, 'APROBAR', d, contexto);
  }

  /** H3: Por aprobar → Rechazada, con motivo; final. */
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
    accion: 'APROBAR' | 'RECHAZAR',
    d: { version: number; motivo?: string },
    contexto?: ContextoPeticion,
  ) {
    const s = esUuid(id)
      ? await this.prisma.solicitudGastoCliente.findUnique({
          where: { id },
          select: { cuenta: { select: { id: true, obraId: true } } },
        })
      : null;
    if (!s) throw new ErrorNegocio('NO_ENCONTRADO');
    const obra = await this.acceso.obraConCuentas(u, s.cuenta.obraId);
    await this.acceso.exigirClienteQueDecide(u, obra.clienteId);
    const r = await this.prisma.$transaction(async (tx) => {
      exigirObraConMovimiento(await bloquearObraCompartida(tx, obra.id));
      await bloquearCuenta(tx, s.cuenta.id);
      const actual = await bloquearSolicitud(tx, id, d.version);
      const a = exigir(
        transicionSolicitud(actual.estado, accion, 'CLI'),
        accion === 'APROBAR' ? 'aprobar la solicitud' : 'rechazar la solicitud',
      );
      const nueva = await tx.solicitudGastoCliente.update({
        where: { id },
        data: {
          estado: a,
          respondidaPor: u.id,
          respondidaEn: this.reloj.ahora(),
          motivo: d.motivo ?? null,
          version: { increment: 1 },
        },
        include: INCLUDE_SOLICITUD,
      });
      await this.auditoria.registrar(
        {
          accion:
            accion === 'APROBAR'
              ? 'GASTOS_CLIENTE_SOLICITUD_APROBADA'
              : 'GASTOS_CLIENTE_SOLICITUD_RECHAZADA',
          usuarioId: u.id,
          contexto,
          entidad: 'solicitud-gasto-cliente',
          entidadId: id,
          obraId: obra.id,
          detalle: {
            cuentaId: s.cuenta.id,
            antes: actual.estado,
            despues: a,
            montoEstimado: monto(actual.montoEstimado),
            motivo: d.motivo ?? null,
          },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic: EVENTOS_GASTOS_CLIENTE.respuestaCliente,
        key: claveCuenta(s.cuenta.id),
        payload: { tipo: 'SOLICITUD', id } satisfies EventoRespuestaCliente,
      });
      return this.publicar(nueva, tx);
    });
    this.outbox.notify();
    return r;
  }
}
