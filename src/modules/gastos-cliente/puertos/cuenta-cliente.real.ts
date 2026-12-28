import { Inject, Injectable } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../../common/errores/error-negocio.js';
import { RELOJ, type RelojPort } from '../../../common/puertos.js';
import type { Moneda } from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../infraestructura/prisma.service.js';
import { AuditoriaService } from '../../auditoria/auditoria.service.js';
import { aFecha } from '../../cronograma/dias.js';
import { hoyDe } from '../../legajos/vistas.js';
import type { AprobacionCompraClientePort } from '../../materiales/puertos/puertos.js';
import type { CuentaClientePort } from '../../obras/puertos/puertos.js';
import type { Tx } from '../acceso.js';
import { transicionSolicitud } from '../dominio/estados.js';
import { superaUmbral, umbralDe } from '../dominio/parametros.js';
import { aLiquidar } from '../dominio/saldo.js';
import { ParametrosGastosCliente } from '../parametros.js';
import {
  bloquearCuenta,
  bloquearObraCompartida,
  bloquearSolicitud,
  exigirObraConMovimiento,
  reimputar,
  resumenEnTx,
} from '../transiciones.js';
import { INCLUDE_SALDO, liquidadaDe, monto, resumenDe } from '../vistas.js';

const MAX_CONCEPTO = 200;

/** H14: "Materiales: " y los materiales de los pedidos, sin tareas ni contratistas. */
export function conceptoDeCompra(materiales: readonly string[]): string {
  const c = `Materiales: ${[...new Set(materiales)].join(', ')}`;
  return c.length <= MAX_CONCEPTO ? c : `${c.slice(0, MAX_CONCEPTO - 1)}…`;
}

/**
 * Lo que la cuenta del cliente cumple para otras specs (plan 012 §6.6):
 * - APROBACION_COMPRA_CLIENTE (009, N-052): la compra que paga el cliente se
 *   carga como gasto en la misma transacción de la compra;
 * - CUENTA_CLIENTE (005, N-053): el saldo por moneda para la liquidación de la
 *   cancelación y si la cuenta está liquidada (019).
 *
 * Solo usa Prisma, la configuración, el outbox y la auditoría (globales).
 */
@Injectable()
export class CuentaClienteReal
  implements AprobacionCompraClientePort, CuentaClientePort
{
  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: Outbox<Tx>,
    private readonly auditoria: AuditoriaService,
    private readonly parametros: ParametrosGastosCliente,
    @Inject(RELOJ) private readonly reloj: RelojPort,
  ) {}

  /**
   * Plan §6.6, paso a paso, dentro de la transacción de la compra (que ya
   * bloqueó los pedidos): obra `FOR SHARE` y abierta (H11, 409
   * TRANSICION_INVALIDA); cuenta de esa moneda `FOR UPDATE` o 422
   * CUENTA_CLIENTE_SIN_CONFIGURAR (H1); solicitud aprobada y sin usar de esa
   * cuenta (422 SOLICITUD_GASTO_INVALIDA) o, sin solicitud, que no supere el
   * umbral (409 APROBACION_PREVIA_REQUERIDA); gasto Cargado de origen compra
   * sin "a nombre de" (H14); reimputar y auditar. Quien llama hace
   * `outbox.notify()` después del commit.
   */
  async cargarCompra(
    tx: Tx,
    c: Parameters<AprobacionCompraClientePort['cargarCompra']>[1],
  ): Promise<void> {
    // T019 (R1): obra FOR SHARE y abierta antes de la cuenta. Orden de la
    // compra: pedidos → obra → cuenta → solicitud. Nadie bloquea la obra y
    // después pedidos, y la cancelación bloquea la obra sin tocar cuentas ni
    // pedidos: con la obra cancelándose, la compra espera y da 409.
    exigirObraConMovimiento(await bloquearObraCompartida(tx, c.obraId));
    const existente = await tx.cuentaCliente.findUnique({
      where: { obraId_moneda: { obraId: c.obraId, moneda: c.moneda } },
      select: { id: true },
    });
    if (!existente) throw new ErrorNegocio('CUENTA_CLIENTE_SIN_CONFIGURAR');
    const cuenta = await bloquearCuenta(tx, existente.id);
    const importe = monto(c.monto);
    if (c.solicitudId) {
      const s = await bloquearSolicitud(tx, c.solicitudId).catch(() => null);
      if (
        !s ||
        s.cuentaId !== cuenta.id ||
        !transicionSolicitud(s.estado, 'USAR', 'SISTEMA', {
          usada: s.gasto !== null,
        }).ok
      )
        throw new ErrorNegocio('SOLICITUD_GASTO_INVALIDA');
    } else {
      const umbral = umbralDe(
        cuenta,
        this.parametros.umbralPorDefecto(cuenta.moneda),
      );
      if (superaUmbral(importe, umbral))
        throw new ErrorNegocio('APROBACION_PREVIA_REQUERIDA', undefined, {
          detalle: { umbral, moneda: cuenta.moneda },
        });
    }
    const pct = this.parametros.reposicionPct;
    const antes = (await resumenEnTx(tx, cuenta.id, pct)).saldo;
    const ahora = this.reloj.ahora();
    const fecha = hoyDe(this.reloj);
    const gasto = await tx.gastoCliente.create({
      data: {
        cuentaId: cuenta.id,
        origen: 'COMPRA_MATERIAL',
        compraId: c.compraId,
        solicitudId: c.solicitudId,
        concepto: conceptoDeCompra(c.materiales),
        proveedor: c.proveedor,
        monto: importe,
        fecha: aFecha(fecha),
        aNombreDe: null,
        estado: 'CARGADO',
        computableEn: ahora,
        cargadoPor: c.usuarioId,
      },
    });
    await reimputar(tx, cuenta, this.outbox, { antes, pct, ahora });
    await this.auditoria.registrar(
      {
        accion: 'GASTOS_CLIENTE_GASTO_CARGADO',
        usuarioId: c.usuarioId,
        contexto: c.contexto,
        entidad: 'gasto-cliente',
        entidadId: gasto.id,
        obraId: c.obraId,
        detalle: {
          cuentaId: cuenta.id,
          origen: 'COMPRA_MATERIAL',
          compraId: c.compraId,
          moneda: cuenta.moneda,
          monto: importe,
          fecha,
          estado: gasto.estado,
          solicitudId: c.solicitudId,
        },
      },
      tx,
    );
  }

  private async resumenes(obraId: string, db: Tx = this.prisma) {
    const cuentas = await db.cuentaCliente.findMany({
      where: { obraId },
      include: INCLUDE_SALDO,
      orderBy: { moneda: 'asc' },
    });
    const pct = this.parametros.reposicionPct;
    return cuentas.map((c) => ({
      moneda: c.moneda,
      resumen: resumenDe(c, pct),
    }));
  }

  /** CA-7.2: −saldo por moneda (positivo, el cliente debe; negativo, el estudio devuelve). */
  async aLiquidar(
    obraId: string,
    tx?: Tx,
  ): Promise<Partial<Record<Moneda, string>>> {
    return Object.fromEntries(
      (await this.resumenes(obraId, tx)).map((c) => [
        c.moneda,
        aLiquidar(c.resumen.saldo),
      ]),
    );
  }

  /** CA-7.1, H9: saldo cero y nada pendiente en todas las monedas. */
  async liquidada(obraId: string): Promise<boolean> {
    return liquidadaDe((await this.resumenes(obraId)).map((c) => c.resumen));
  }
}
