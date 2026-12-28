// Spec 012 (plan §4, §10): bloqueos en orden fijo para que el saldo, la
// imputación y el aviso de reposición sean exactos con operaciones
// simultáneas: obra `FOR SHARE`, después la cuenta `FOR UPDATE`, después la
// solicitud, el gasto o el movimiento (con `version`).
import type { Outbox } from '@nestjs/outbox';
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type { EstadoObra } from '../../generated/prisma/enums.js';
import type { Tx } from './acceso.js';
import type { Resultado } from './dominio/estados.js';
import { admiteMovimiento } from './dominio/obra.js';
import { cruzoMinimo } from './dominio/parametros.js';
import { imputar } from './dominio/saldo.js';
import {
  claveCuenta,
  EVENTOS_GASTOS_CLIENTE,
  type EventoReposicion,
} from './eventos.js';
import {
  creditosNetos,
  INCLUDE_SALDO,
  type ResumenVista,
  resumenDe,
} from './vistas.js';

export function exigir<E>(r: Resultado<E>, que: string): E {
  if (r.ok) return r.a;
  throw new ErrorNegocio(
    r.error,
    r.error === 'SIN_PERMISO' ? undefined : `No se puede ${que} en este estado`,
  );
}

/**
 * Lee el estado de la obra con `FOR SHARE`: una cancelación simultánea espera
 * al commit y el estado leído sigue valiendo hasta entonces.
 */
export async function bloquearObraCompartida(tx: Tx, obraId: string) {
  const [o] = await tx.$queryRaw<{ estado: EstadoObra; cliente_id: string }[]>`
    SELECT estado, cliente_id FROM obras WHERE id = ${obraId}::uuid FOR SHARE`;
  if (!o) throw new ErrorNegocio('NO_ENCONTRADO');
  return { estado: o.estado, clienteId: o.cliente_id };
}

/** H11: configurar, solicitar, cargar, decidir y pagar solo con la obra abierta. */
export function exigirObraConMovimiento(o: { estado: EstadoObra }) {
  if (!admiteMovimiento(o.estado))
    throw new ErrorNegocio(
      'TRANSICION_INVALIDA',
      'La obra no admite movimientos en la cuenta del cliente en este estado',
    );
}

export async function bloquearCuenta(tx: Tx, id: string, version?: number) {
  await tx.$executeRaw`SELECT 1 FROM cuentas_cliente WHERE id = ${id}::uuid FOR UPDATE`;
  const c = await tx.cuentaCliente.findUnique({ where: { id } });
  if (!c) throw new ErrorNegocio('NO_ENCONTRADO');
  if (version !== undefined && c.version !== version)
    throw new ErrorNegocio('CUENTA_MODIFICADA');
  return c;
}

export async function bloquearSolicitud(tx: Tx, id: string, version?: number) {
  await tx.$executeRaw`SELECT 1 FROM solicitudes_gasto_cliente WHERE id = ${id}::uuid FOR UPDATE`;
  const s = await tx.solicitudGastoCliente.findUnique({
    where: { id },
    include: { gasto: { select: { id: true } } },
  });
  if (!s) throw new ErrorNegocio('NO_ENCONTRADO');
  if (version !== undefined && s.version !== version)
    throw new ErrorNegocio('SOLICITUD_MODIFICADA');
  return s;
}

export async function bloquearGasto(tx: Tx, id: string, version?: number) {
  await tx.$executeRaw`SELECT 1 FROM gastos_cliente WHERE id = ${id}::uuid FOR UPDATE`;
  const g = await tx.gastoCliente.findUnique({ where: { id } });
  if (!g) throw new ErrorNegocio('NO_ENCONTRADO');
  if (version !== undefined && g.version !== version)
    throw new ErrorNegocio('GASTO_MODIFICADO');
  return g;
}

export async function bloquearMovimiento(tx: Tx, id: string, version?: number) {
  await tx.$executeRaw`SELECT 1 FROM movimientos_cuenta_cliente WHERE id = ${id}::uuid FOR UPDATE`;
  const m = await tx.movimientoCuentaCliente.findUnique({ where: { id } });
  if (!m) throw new ErrorNegocio('NO_ENCONTRADO');
  if (version !== undefined && m.version !== version)
    throw new ErrorNegocio('MOVIMIENTO_MODIFICADO');
  return m;
}

/** Resumen de la cuenta leído en la transacción (con la cuenta ya bloqueada). */
export async function resumenEnTx(tx: Tx, cuentaId: string, pct: number) {
  return resumenDe(
    await tx.cuentaCliente.findUniqueOrThrow({
      where: { id: cuentaId },
      include: INCLUDE_SALDO,
    }),
    pct,
  );
}

/**
 * El corazón del saldo (plan §4, H4, H5, CA-5.2). Con la cuenta ya bloqueada
 * y la operación ya hecha:
 * 1. lee movimientos y gastos y calcula el resumen;
 * 2. pasa a PAGADO lo que cubren los créditos, del más viejo al más nuevo;
 * 3. en FONDO_ANTICIPADO, si el saldo cruzó el mínimo desde `antes` (el saldo
 *    previo a la operación), encola `gastos-cliente.reposicion`.
 *
 * Quien llama hace `outbox.notify()` después del commit.
 */
export async function reimputar(
  tx: Tx,
  cuenta: { id: string },
  outbox: Outbox<Tx>,
  o: { antes: string; pct: number; ahora: Date },
): Promise<ResumenVista> {
  const c = await tx.cuentaCliente.findUniqueOrThrow({
    where: { id: cuenta.id },
    include: INCLUDE_SALDO,
  });
  const r = resumenDe(c, o.pct);
  const ids = imputar(creditosNetos(r), c.gastos);
  if (ids.length > 0)
    await tx.gastoCliente.updateMany({
      where: { id: { in: ids }, estado: { in: ['CARGADO', 'ACEPTADO'] } },
      data: { estado: 'PAGADO', pagadoEn: o.ahora, version: { increment: 1 } },
    });
  if (
    c.modalidad === 'FONDO_ANTICIPADO' &&
    r.minimo !== null &&
    cruzoMinimo(o.antes, r.saldo, r.minimo)
  )
    await outbox.add(tx, {
      topic: EVENTOS_GASTOS_CLIENTE.reposicion,
      key: claveCuenta(c.id),
      payload: {
        cuentaId: c.id,
        saldo: r.saldo,
        minimo: r.minimo,
      } satisfies EventoReposicion,
    });
  return r;
}
