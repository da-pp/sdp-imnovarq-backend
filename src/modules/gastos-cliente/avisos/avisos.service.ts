import { Inject, Injectable } from '@nestjs/common';
import { OnOutboxMessage } from '@nestjs/outbox';
import { NOTIFICADOR, type NotificadorPort } from '../../../common/puertos.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { nombreCliente } from '../../cobros/vistas.js';
import { aDia } from '../../cronograma/dias.js';
import {
  EVENTOS_GASTOS_CLIENTE,
  type EventoGastoPorAceptar,
  type EventoMovimiento,
  type EventoReposicion,
  type EventoRespuestaCliente,
  type EventoSolicitudEnviada,
} from '../eventos.js';
import { monto } from '../vistas.js';

const TITULAR = {
  select: {
    nombre: true,
    apellido: true,
    razonSocial: true,
    email: true,
    usuario: { select: { id: true, email: true, nombre: true } },
  },
} as const;

type Titular = {
  nombre: string;
  apellido: string;
  razonSocial: string | null;
  email: string | null;
  usuario: { id: string; email: string | null; nombre: string } | null;
};

const PERSONA = { id: true, email: true, nombre: true } as const;

/** Cuenta con su moneda, la obra y el titular. */
const CUENTA = {
  moneda: true,
  obra: { select: { id: true, nombre: true, cliente: TITULAR } },
} as const;

/** Destinatario del titular de la ficha (H10): su usuario o, si no, el email de la ficha. */
const destinoTitular = (t: Titular) => {
  const email = t.usuario?.email ?? t.email;
  return email
    ? {
        id: t.usuario?.id ?? null,
        email,
        nombre: t.usuario?.nombre ?? t.nombre,
      }
    : null;
};

/**
 * Avisos de la cuenta del cliente (plan 012 §6.8, H10): consumidor
 * `gastos-cliente-avisos`, solo email hasta la 018. Los del cliente van al
 * titular. Si el destinatario es quien hizo la acción, no se manda. Un
 * registro que ya no existe no se avisa (no traba el outbox).
 */
@Injectable()
export class AvisosGastosCliente {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(NOTIFICADOR) private readonly notificador: NotificadorPort,
  ) {}

  /** CA-5.2: REPOSICION_FONDO_CLIENTE al titular, con el saldo y el mínimo del cruce. */
  @OnOutboxMessage(EVENTOS_GASTOS_CLIENTE.reposicion, {
    consumer: 'gastos-cliente-avisos',
  })
  async alCruzarMinimo(e: EventoReposicion): Promise<void> {
    const c = await this.prisma.cuentaCliente.findUnique({
      where: { id: e.cuentaId },
      select: {
        moneda: true,
        obra: {
          select: { id: true, nombre: true, cliente: TITULAR },
        },
      },
    });
    const para = c && destinoTitular(c.obra.cliente);
    if (!c || !para) return;
    await this.notificador.enviar({
      tipo: 'REPOSICION_FONDO_CLIENTE',
      para: para.email,
      datos: {
        destinatario: para.nombre,
        cuentaId: e.cuentaId,
        obra: c.obra.nombre,
        obraId: c.obra.id,
        saldo: e.saldo,
        minimo: e.minimo,
        moneda: c.moneda,
      },
    });
  }

  /** CA-3.1: SOLICITUD_GASTO_CLIENTE al titular. */
  @OnOutboxMessage(EVENTOS_GASTOS_CLIENTE.solicitudEnviada, {
    consumer: 'gastos-cliente-avisos',
  })
  async alEnviarSolicitud(e: EventoSolicitudEnviada): Promise<void> {
    const s = await this.prisma.solicitudGastoCliente.findUnique({
      where: { id: e.solicitudId },
      select: {
        concepto: true,
        proveedor: true,
        montoEstimado: true,
        solicitadaPor: true,
        cuenta: { select: CUENTA },
      },
    });
    const para = s && destinoTitular(s.cuenta.obra.cliente);
    if (!s || !para || para.id === s.solicitadaPor) return;
    await this.notificador.enviar({
      tipo: 'SOLICITUD_GASTO_CLIENTE',
      para: para.email,
      datos: {
        destinatario: para.nombre,
        solicitudId: e.solicitudId,
        obra: s.cuenta.obra.nombre,
        obraId: s.cuenta.obra.id,
        concepto: s.concepto,
        proveedor: s.proveedor,
        montoEstimado: monto(s.montoEstimado),
        moneda: s.cuenta.moneda,
      },
    });
  }

  /** CA-2.3: GASTO_CLIENTE_POR_ACEPTAR al titular (sin ticket no suma hasta que acepte). */
  @OnOutboxMessage(EVENTOS_GASTOS_CLIENTE.gastoPorAceptar, {
    consumer: 'gastos-cliente-avisos',
  })
  async alCargarSinTicket(e: EventoGastoPorAceptar): Promise<void> {
    const g = await this.prisma.gastoCliente.findUnique({
      where: { id: e.gastoId },
      select: {
        concepto: true,
        proveedor: true,
        monto: true,
        cargadoPor: true,
        cuenta: { select: CUENTA },
      },
    });
    const para = g && destinoTitular(g.cuenta.obra.cliente);
    if (!g || !para || para.id === g.cargadoPor) return;
    await this.notificador.enviar({
      tipo: 'GASTO_CLIENTE_POR_ACEPTAR',
      para: para.email,
      datos: {
        destinatario: para.nombre,
        gastoId: e.gastoId,
        obra: g.cuenta.obra.nombre,
        obraId: g.cuenta.obra.id,
        concepto: g.concepto,
        proveedor: g.proveedor,
        monto: monto(g.monto),
        moneda: g.cuenta.moneda,
      },
    });
  }

  /**
   * CA-4.2: RESPUESTA_GASTO_CLIENTE a la Arquitecta que solicitó o cargó:
   * aprobada o rechazada, aceptado o rechazado, con motivo.
   */
  @OnOutboxMessage(EVENTOS_GASTOS_CLIENTE.respuestaCliente, {
    consumer: 'gastos-cliente-avisos',
  })
  async alResponderCliente(e: EventoRespuestaCliente): Promise<void> {
    const r =
      e.tipo === 'SOLICITUD'
        ? await this.prisma.solicitudGastoCliente
            .findUnique({
              where: { id: e.id },
              select: {
                concepto: true,
                montoEstimado: true,
                estado: true,
                motivo: true,
                respondidaPor: true,
                solicitante: { select: PERSONA },
                cuenta: { select: CUENTA },
              },
            })
            .then(
              (s) =>
                s && {
                  concepto: s.concepto,
                  monto: s.montoEstimado,
                  resultado: s.estado as string,
                  motivo: s.motivo,
                  actor: s.respondidaPor,
                  para: s.solicitante,
                  cuenta: s.cuenta,
                },
            )
        : await this.prisma.gastoCliente
            .findUnique({
              where: { id: e.id },
              select: {
                concepto: true,
                monto: true,
                estado: true,
                motivoRechazo: true,
                aceptadoPor: true,
                rechazadoPor: true,
                cargador: { select: PERSONA },
                cuenta: { select: CUENTA },
              },
            })
            .then(
              (g) =>
                g && {
                  concepto: g.concepto,
                  monto: g.monto,
                  resultado: g.estado as string,
                  motivo: g.motivoRechazo,
                  actor: g.aceptadoPor ?? g.rechazadoPor,
                  para: g.cargador,
                  cuenta: g.cuenta,
                },
            );
    if (!r || !r.para.email || r.para.id === r.actor) return;
    await this.notificador.enviar({
      tipo: 'RESPUESTA_GASTO_CLIENTE',
      para: r.para.email,
      datos: {
        destinatario: r.para.nombre,
        tipo: e.tipo,
        id: e.id,
        resultado: r.resultado,
        motivo: r.motivo,
        cliente: nombreCliente(r.cuenta.obra.cliente),
        concepto: r.concepto,
        monto: monto(r.monto),
        moneda: r.cuenta.moneda,
        obra: r.cuenta.obra.nombre,
        obraId: r.cuenta.obra.id,
      },
    });
  }

  /** Movimiento con su cuenta, la obra, el titular y quien lo subió. */
  private movimiento(id: string) {
    return this.prisma.movimientoCuentaCliente.findUnique({
      where: { id },
      select: {
        tipo: true,
        montoDeclarado: true,
        monto: true,
        fecha: true,
        medio: true,
        motivoRechazo: true,
        reciboNumero: true,
        revisadoPor: true,
        subidor: { select: PERSONA },
        cuenta: { select: { id: true, ...CUENTA } },
      },
    });
  }

  /**
   * H10: quien subió el comprobante y el titular, sin repetir el email y sin
   * avisarle a quien hizo la acción.
   */
  private destinosDe(
    m: NonNullable<Awaited<ReturnType<AvisosGastosCliente['movimiento']>>>,
    conSubidor: boolean,
  ) {
    const lista = [
      ...(conSubidor && m.subidor.email
        ? [
            {
              id: m.subidor.id as string | null,
              email: m.subidor.email,
              nombre: m.subidor.nombre,
            },
          ]
        : []),
      ...[destinoTitular(m.cuenta.obra.cliente)].filter((d) => d !== null),
    ];
    const vistos = new Set<string>();
    return lista.filter((d) => {
      if (d.id !== null && d.id === m.revisadoPor) return false;
      if (vistos.has(d.email)) return false;
      vistos.add(d.email);
      return true;
    });
  }

  /** CA-4.3: COMPROBANTE_CUENTA_SUBIDO a cada persona de Administración activa. */
  @OnOutboxMessage(EVENTOS_GASTOS_CLIENTE.comprobanteSubido, {
    consumer: 'gastos-cliente-avisos',
  })
  async alSubirComprobante({ movimientoId }: EventoMovimiento): Promise<void> {
    const m = await this.movimiento(movimientoId);
    if (!m) return;
    const admins = await this.prisma.usuario.findMany({
      where: { perfil: 'ADMINISTRACION', estado: 'ACTIVA' },
      select: { email: true },
    });
    for (const a of admins)
      await this.notificador.enviar({
        tipo: 'COMPROBANTE_CUENTA_SUBIDO',
        para: a.email,
        datos: {
          movimientoId,
          cuentaId: m.cuenta.id,
          cliente: nombreCliente(m.cuenta.obra.cliente),
          obra: m.cuenta.obra.nombre,
          obraId: m.cuenta.obra.id,
          tipo: m.tipo,
          monto: monto(m.montoDeclarado),
          moneda: m.cuenta.moneda,
        },
      });
  }

  /** CA-4.3: COMPROBANTE_CUENTA_RECHAZADO a quien lo subió y al titular, con el motivo. */
  @OnOutboxMessage(EVENTOS_GASTOS_CLIENTE.comprobanteRechazado, {
    consumer: 'gastos-cliente-avisos',
  })
  async alRechazarComprobante({
    movimientoId,
  }: EventoMovimiento): Promise<void> {
    const m = await this.movimiento(movimientoId);
    if (!m) return;
    for (const para of this.destinosDe(m, true))
      await this.notificador.enviar({
        tipo: 'COMPROBANTE_CUENTA_RECHAZADO',
        para: para.email,
        datos: {
          destinatario: para.nombre,
          movimientoId,
          obra: m.cuenta.obra.nombre,
          obraId: m.cuenta.obra.id,
          tipo: m.tipo,
          monto: monto(m.montoDeclarado),
          moneda: m.cuenta.moneda,
          motivo: m.motivoRechazo,
        },
      });
  }

  /**
   * CA-4.3, H13: PAGO_CUENTA_VALIDADO a quien lo subió y al titular, con el
   * número de recibo (aviso de pago obligatorio).
   */
  @OnOutboxMessage(EVENTOS_GASTOS_CLIENTE.pagoValidado, {
    consumer: 'gastos-cliente-avisos',
  })
  async alValidarPago({ movimientoId }: EventoMovimiento): Promise<void> {
    const m = await this.movimiento(movimientoId);
    if (!m) return;
    for (const para of this.destinosDe(m, true))
      await this.notificador.enviar({
        tipo: 'PAGO_CUENTA_VALIDADO',
        para: para.email,
        datos: {
          destinatario: para.nombre,
          movimientoId,
          obra: m.cuenta.obra.nombre,
          obraId: m.cuenta.obra.id,
          tipo: m.tipo,
          monto: monto(m.monto ?? m.montoDeclarado),
          moneda: m.cuenta.moneda,
          recibo: m.reciboNumero,
        },
      });
  }

  /** H8: DEVOLUCION_CUENTA_REGISTRADA al titular. */
  @OnOutboxMessage(EVENTOS_GASTOS_CLIENTE.devolucionRegistrada, {
    consumer: 'gastos-cliente-avisos',
  })
  async alDevolver({ movimientoId }: EventoMovimiento): Promise<void> {
    const m = await this.movimiento(movimientoId);
    if (!m) return;
    for (const para of this.destinosDe(m, false))
      await this.notificador.enviar({
        tipo: 'DEVOLUCION_CUENTA_REGISTRADA',
        para: para.email,
        datos: {
          destinatario: para.nombre,
          movimientoId,
          obra: m.cuenta.obra.nombre,
          obraId: m.cuenta.obra.id,
          monto: monto(m.monto ?? m.montoDeclarado),
          moneda: m.cuenta.moneda,
          medio: m.medio,
          fecha: aDia(m.fecha),
        },
      });
  }
}
