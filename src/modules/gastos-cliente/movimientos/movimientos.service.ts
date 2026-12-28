import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import type { ContextoPeticion } from '../../../common/contexto.js';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { altaIdempotente, mismoCuerpo } from '../../../common/idempotencia.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type {
  EstadoObra,
  MedioPago,
  MovimientoCuentaCliente,
  TipoMovimientoCuenta,
} from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { ArchivosService } from '../../archivos/archivos.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import type { UsuarioActual } from '../../auth/sesion-actual.js';
import { hoyEnArgentina } from '../../cobros/disparadores/fechas.js';
import { nombreCliente } from '../../cobros/vistas.js';
import { aDia, aFecha } from '../../cronograma/dias.js';
import { siguienteNumeroDe } from '../../numeracion/numeracion.js';
import { comparar, dec } from '../../presupuestos/dominio/decimal.js';
import {
  AccesoGastosCliente,
  esUuid,
  exigirAdministracion,
  exigirFechaPasada,
  type Tx,
} from '../acceso.js';
import { exigirComprobante } from '../archivos/registro.js';
import { transicionMovimiento } from '../dominio/estados.js';
import { admiteDevolucion } from '../dominio/obra.js';
import type {
  FiltroComprobantes,
  NuevaDevolucion,
  NuevoPago,
  NuevoPagoManual,
  Rechazo,
  Validacion,
} from '../esquemas.js';
import {
  claveCuenta,
  EVENTOS_GASTOS_CLIENTE,
  type EventoMovimiento,
} from '../eventos.js';
import { ParametrosGastosCliente } from '../parametros.js';
import {
  bloquearCuenta,
  bloquearMovimiento,
  bloquearObraCompartida,
  exigirObraConMovimiento,
  reimputar,
  resumenEnTx,
} from '../transiciones.js';
import {
  INCLUDE_SALDO,
  monto,
  movimientoVista,
  obraRef,
  type ResumenVista,
  resumenDe,
} from '../vistas.js';

type Accion =
  | 'GASTOS_CLIENTE_COMPROBANTE_SUBIDO'
  | 'GASTOS_CLIENTE_PAGO_MANUAL'
  | 'GASTOS_CLIENTE_DEVOLUCION';

/** Alta de un movimiento: lo que se compara en la idempotencia y se guarda. */
type Alta = {
  id: string;
  cuentaId: string;
  monto: string;
  fecha: string;
  medio: MedioPago;
  archivoId: string;
};

const ENTIDAD = 'movimiento-cuenta-cliente';

/**
 * Pagos, depósitos, validación, recibo y devolución de la cuenta del cliente
 * (RF-4, RF-5, H8, H13; plan §6.5). El circuito y los permisos son los de
 * `comprobantes-recibos` de la 004 (regla 5, N-050), sin tocar sus cuotas,
 * pagos ni recibos: el recibo REC comparte la serie. Toda operación bloquea
 * la cuenta y reimputa (H5).
 */
@Injectable()
export class MovimientosService {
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
    id: string,
    resumen?: ResumenVista,
  ): Promise<{
    movimiento: ReturnType<typeof movimientoVista>;
    resumen: ResumenVista;
  }> {
    const m = await tx.movimientoCuentaCliente.findUniqueOrThrow({
      where: { id },
    });
    return {
      movimiento: movimientoVista(m),
      resumen: resumen ?? (await resumenEnTx(tx, m.cuentaId, this.pct)),
    };
  }

  /** Año argentino del recibo: un pago del 31/12 a la noche es de ese año. */
  private numeroRecibo(tx: Tx, ahora: Date) {
    return siguienteNumeroDe(tx, 'REC', hoyEnArgentina(ahora).getUTCFullYear());
  }

  /**
   * Alta idempotente de un movimiento en una transacción: obra `FOR SHARE`
   * (con la guarda de estado de cada operación), cuenta `FOR UPDATE`,
   * comprobante de quien registra y sin usar, el alta (que puede exigir algo
   * del saldo previo), reimputar, auditoría y outbox.
   */
  private async alta(
    u: UsuarioActual,
    a: Alta,
    o: {
      obraId: string;
      guarda: (o: { estado: EstadoObra }) => void;
      accion: Accion;
      evento: string;
      contexto?: ContextoPeticion;
      datos: (
        c: { modalidad: string },
        antes: ResumenVista,
        ahora: Date,
        tx: Tx,
      ) => Promise<{
        tipo: TipoMovimientoCuenta;
        estado: 'SUBIDO' | 'VALIDADO';
        validado?: { reciboNumero: string | null };
      }>;
    },
  ) {
    const r = await altaIdempotente({
      id: a.id,
      buscar: (id) =>
        this.prisma.movimientoCuentaCliente.findUnique({ where: { id } }),
      igual: (x: MovimientoCuentaCliente) =>
        mismoCuerpo(a, {
          id: x.id,
          cuentaId: x.cuentaId,
          monto: monto(x.montoDeclarado),
          fecha: aDia(x.fecha),
          medio: x.medio,
          archivoId: x.comprobanteArchivoId,
        }),
      publicar: (x) => this.publicar(this.prisma, x.id),
      crear: () =>
        this.prisma.$transaction(async (tx) => {
          o.guarda(await bloquearObraCompartida(tx, o.obraId));
          const c = await bloquearCuenta(tx, a.cuentaId);
          await exigirComprobante(tx, o.obraId, a.archivoId, u);
          const antes = await resumenEnTx(tx, c.id, this.pct);
          const ahora = this.reloj.ahora();
          const d = await o.datos(c, antes, ahora, tx);
          const validado = d.estado === 'VALIDADO';
          await tx.movimientoCuentaCliente.create({
            data: {
              id: a.id,
              cuentaId: c.id,
              tipo: d.tipo,
              estado: d.estado,
              montoDeclarado: a.monto,
              monto: validado ? a.monto : null,
              fecha: aFecha(a.fecha),
              fechaAcreditacion: validado ? aFecha(a.fecha) : null,
              medio: a.medio,
              comprobanteArchivoId: a.archivoId,
              subidoPor: u.id,
              ...(validado && {
                revisadoPor: u.id,
                revisadoEn: ahora,
                reciboNumero: d.validado?.reciboNumero ?? null,
                reciboEmitidoEn: d.validado?.reciboNumero ? ahora : null,
              }),
            },
          });
          const resumen = await reimputar(tx, c, this.outbox, {
            antes: antes.saldo,
            pct: this.pct,
            ahora,
          });
          await this.auditoria.registrar(
            {
              accion: o.accion,
              usuarioId: u.id,
              contexto: o.contexto,
              entidad: ENTIDAD,
              entidadId: a.id,
              obraId: o.obraId,
              detalle: {
                cuentaId: c.id,
                tipo: d.tipo,
                moneda: c.moneda,
                monto: a.monto,
                fecha: a.fecha,
                medio: a.medio,
                archivoId: a.archivoId,
                recibo: d.validado?.reciboNumero ?? null,
              },
            },
            tx,
          );
          await this.outbox.add(tx, {
            topic: o.evento,
            key: claveCuenta(c.id),
            payload: { movimientoId: a.id } satisfies EventoMovimiento,
          });
          return this.publicar(tx, a.id, resumen);
        }),
    });
    if (!r.existente) this.outbox.notify();
    return r;
  }

  /**
   * CA-4.3, CA-5.1: el titular o un contacto Completo sube el comprobante de
   * un pago (cuenta corriente) o de un depósito (fondo), de cualquier monto
   * (H4). Queda Subido hasta que Administración lo revise. Idempotente.
   */
  async pagar(
    u: UsuarioActual,
    cuentaId: string,
    p: NuevoPago,
    contexto?: ContextoPeticion,
  ) {
    const cuenta = await this.acceso.cuenta(cuentaId);
    const obra = await this.acceso.obraConCuentas(u, cuenta.obraId);
    await this.acceso.exigirClienteQueDecide(u, obra.clienteId);
    exigirFechaPasada(p.fecha, this.reloj);
    return this.alta(
      u,
      {
        id: p.id,
        cuentaId,
        monto: monto(p.monto),
        fecha: p.fecha,
        medio: 'TRANSFERENCIA',
        archivoId: p.comprobanteId,
      },
      {
        obraId: obra.id,
        guarda: exigirObraConMovimiento,
        accion: 'GASTOS_CLIENTE_COMPROBANTE_SUBIDO',
        evento: EVENTOS_GASTOS_CLIENTE.comprobanteSubido,
        contexto,
        datos: (c) =>
          Promise.resolve({
            tipo:
              c.modalidad === 'FONDO_ANTICIPADO' ? 'DEPOSITO' : 'PAGO_SALDO',
            estado: 'SUBIDO',
          }),
      },
    );
  }

  /**
   * H13: Administración registra un pago en efectivo con recibo firmado o
   * una transferencia sin comprobante del cliente. Nace Validado, con recibo
   * REC y el mismo aviso que validar; en el fondo es un depósito (cuenta para
   * el mínimo).
   */
  async pagoManual(
    u: UsuarioActual,
    cuentaId: string,
    p: NuevoPagoManual,
    contexto?: ContextoPeticion,
  ) {
    exigirAdministracion(u);
    const cuenta = await this.acceso.cuenta(cuentaId);
    const obra = await this.acceso.obraConCuentas(u, cuenta.obraId);
    exigirFechaPasada(p.fechaAcreditacion, this.reloj);
    return this.alta(
      u,
      {
        id: p.id,
        cuentaId,
        monto: monto(p.monto),
        fecha: p.fechaAcreditacion,
        medio: p.medio,
        archivoId: p.adjuntoId,
      },
      {
        obraId: obra.id,
        guarda: exigirObraConMovimiento,
        accion: 'GASTOS_CLIENTE_PAGO_MANUAL',
        evento: EVENTOS_GASTOS_CLIENTE.pagoValidado,
        contexto,
        datos: async (c, _antes, ahora, tx) => ({
          tipo: c.modalidad === 'FONDO_ANTICIPADO' ? 'DEPOSITO' : 'PAGO_SALDO',
          estado: 'VALIDADO',
          validado: { reciboNumero: await this.numeroRecibo(tx, ahora) },
        }),
      },
    );
  }

  /**
   * H8: Administración devuelve un saldo a favor del cliente, hasta ese
   * saldo (si no, 422 DEVOLUCION_SUPERA_SALDO). Nace Validada y sin recibo:
   * no es un cobro. Con la obra abierta o Finalizada; en Cancelada devuelve
   * la 005.
   */
  async devolver(
    u: UsuarioActual,
    cuentaId: string,
    d: NuevaDevolucion,
    contexto?: ContextoPeticion,
  ) {
    exigirAdministracion(u);
    const cuenta = await this.acceso.cuenta(cuentaId);
    const obra = await this.acceso.obraConCuentas(u, cuenta.obraId);
    exigirFechaPasada(d.fecha, this.reloj);
    const importe = monto(d.monto);
    return this.alta(
      u,
      {
        id: d.id,
        cuentaId,
        monto: importe,
        fecha: d.fecha,
        medio: d.medio,
        archivoId: d.comprobanteId,
      },
      {
        obraId: obra.id,
        guarda: (o) => {
          if (!admiteDevolucion(o.estado))
            throw new ErrorNegocio(
              'TRANSICION_INVALIDA',
              'La obra no admite devoluciones de la cuenta del cliente en este estado',
            );
        },
        accion: 'GASTOS_CLIENTE_DEVOLUCION',
        evento: EVENTOS_GASTOS_CLIENTE.devolucionRegistrada,
        contexto,
        datos: (_c, antes) => {
          if (comparar(dec(importe), dec(antes.saldo)) > 0)
            throw new ErrorNegocio('DEVOLUCION_SUPERA_SALDO', undefined, {
              detalle: { saldo: antes.saldo },
            });
          return Promise.resolve({
            tipo: 'DEVOLUCION',
            estado: 'VALIDADO',
            validado: { reciboNumero: null },
          });
        },
      },
    );
  }

  /** El movimiento con su cuenta y su obra; si no existe, 404. */
  private async movimiento(id: string) {
    const m = esUuid(id)
      ? await this.prisma.movimientoCuentaCliente.findUnique({
          where: { id },
          include: { cuenta: { select: { id: true, obraId: true } } },
        })
      : null;
    if (!m) throw new ErrorNegocio('NO_ENCONTRADO');
    return m;
  }

  /**
   * Plan §6.5, validar paso a paso: cuenta y movimiento bloqueados en orden;
   * sigue Subido (si no, 409 COMPROBANTE_YA_REVISADO); Validado con el monto
   * y la fecha de acreditación y recibo REC de la serie de la 004; reimputa
   * (CA-4.3); el PDF y el aviso salen por el outbox. En cualquier estado de
   * la obra: la plata ya llegó (H11, H16).
   */
  async validar(
    u: UsuarioActual,
    id: string,
    v: Validacion,
    contexto?: ContextoPeticion,
  ) {
    exigirAdministracion(u);
    exigirFechaPasada(v.fechaAcreditacion, this.reloj);
    return this.revisar(u, id, 'VALIDAR', v.version, contexto, {
      montoAcreditado: monto(v.montoAcreditado),
      fechaAcreditacion: v.fechaAcreditacion,
    });
  }

  /** SUBIDO → RECHAZADO con motivo; no mueve el saldo. En cualquier estado de la obra. */
  async rechazar(
    u: UsuarioActual,
    id: string,
    r: Rechazo,
    contexto?: ContextoPeticion,
  ) {
    exigirAdministracion(u);
    return this.revisar(u, id, 'RECHAZAR', r.version, contexto, {
      motivo: r.motivo,
    });
  }

  private async revisar(
    u: UsuarioActual,
    id: string,
    accion: 'VALIDAR' | 'RECHAZAR',
    version: number,
    contexto: ContextoPeticion | undefined,
    d: {
      montoAcreditado?: string;
      fechaAcreditacion?: string;
      motivo?: string;
    },
  ) {
    const m = await this.movimiento(id);
    await this.acceso.obraConCuentas(u, m.cuenta.obraId);
    const r = await this.prisma.$transaction(async (tx) => {
      const c = await bloquearCuenta(tx, m.cuenta.id);
      const antes = (await resumenEnTx(tx, c.id, this.pct)).saldo;
      const actual = await bloquearMovimiento(tx, id, version);
      const t = transicionMovimiento(actual.estado, accion, 'ADM');
      if (!t.ok)
        throw new ErrorNegocio(
          t.error === 'SIN_PERMISO' ? 'SIN_PERMISO' : 'COMPROBANTE_YA_REVISADO',
        );
      const ahora = this.reloj.ahora();
      const reciboNumero =
        accion === 'VALIDAR' ? await this.numeroRecibo(tx, ahora) : null;
      await tx.movimientoCuentaCliente.update({
        where: { id },
        data:
          accion === 'VALIDAR'
            ? {
                estado: t.a,
                monto: d.montoAcreditado,
                fechaAcreditacion: aFecha(d.fechaAcreditacion!),
                revisadoPor: u.id,
                revisadoEn: ahora,
                reciboNumero,
                reciboEmitidoEn: ahora,
                version: { increment: 1 },
              }
            : {
                estado: t.a,
                revisadoPor: u.id,
                revisadoEn: ahora,
                motivoRechazo: d.motivo,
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
            accion === 'VALIDAR'
              ? 'GASTOS_CLIENTE_PAGO_VALIDADO'
              : 'GASTOS_CLIENTE_COMPROBANTE_RECHAZADO',
          usuarioId: u.id,
          contexto,
          entidad: ENTIDAD,
          entidadId: id,
          obraId: m.cuenta.obraId,
          detalle: {
            cuentaId: c.id,
            tipo: actual.tipo,
            moneda: c.moneda,
            montoDeclarado: monto(actual.montoDeclarado),
            montoAcreditado: d.montoAcreditado ?? null,
            fechaAcreditacion: d.fechaAcreditacion ?? null,
            recibo: reciboNumero,
            motivo: d.motivo ?? null,
          },
        },
        tx,
      );
      await this.outbox.add(tx, {
        topic:
          accion === 'VALIDAR'
            ? EVENTOS_GASTOS_CLIENTE.pagoValidado
            : EVENTOS_GASTOS_CLIENTE.comprobanteRechazado,
        key: claveCuenta(c.id),
        payload: { movimientoId: id } satisfies EventoMovimiento,
      });
      return this.publicar(tx, id, resumen);
    });
    this.outbox.notify();
    return r;
  }

  /** Panel de Administración (plan §6.5): movimientos por estado con su cuenta. */
  async comprobantes(u: UsuarioActual, f: FiltroComprobantes) {
    exigirAdministracion(u);
    const ms = await this.prisma.movimientoCuentaCliente.findMany({
      where: { estado: f.estado },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 500,
      include: {
        cuenta: {
          include: {
            ...INCLUDE_SALDO,
            obra: {
              select: {
                id: true,
                nombre: true,
                estado: true,
                cliente: {
                  select: { nombre: true, apellido: true, razonSocial: true },
                },
              },
            },
          },
        },
      },
    });
    return ms.map(({ cuenta, ...m }) => ({
      movimiento: movimientoVista(m),
      cuenta: {
        id: cuenta.id,
        moneda: cuenta.moneda,
        modalidad: cuenta.modalidad,
      },
      obra: obraRef(cuenta.obra),
      cliente: { nombre: nombreCliente(cuenta.obra.cliente) },
      resumen: resumenDe(cuenta, this.pct),
    }));
  }

  /** El comprobante del movimiento, con el alcance de la obra. */
  async comprobante(u: UsuarioActual, id: string) {
    const m = await this.movimiento(id);
    await this.acceso.obraConCuentas(u, m.cuenta.obraId);
    return this.archivos.abrir(m.comprobanteArchivoId, false);
  }

  /** El movimiento validado con recibo, con el alcance de la obra; sin recibo, 404. */
  async conRecibo(u: UsuarioActual, id: string) {
    const m = await this.movimiento(id);
    await this.acceso.obraConCuentas(u, m.cuenta.obraId);
    if (!m.reciboNumero)
      throw new ErrorNegocio('NO_ENCONTRADO', 'El movimiento no tiene recibo');
    return { id: m.id, numero: m.reciboNumero, pdfKey: m.reciboPdfKey };
  }
}
