// Spec 013 (plan §4, §6.6, §10): bloqueos de terminaciones en orden fijo.
// Obra `FOR SHARE` → selección o visita (`FOR UPDATE` + `version`) → producto
// o venta (por el puerto VENTAS_CATALOGO) → pago.
import { ErrorNegocio } from '../../common/errores/error-negocio.js';
import type {
  EstadoCompraEleccion,
  EstadoObra,
  EstadoSeleccion,
} from '../../generated/prisma/enums.js';
import type { Tx } from './acceso.js';
import { admiteCompra, admiteMovimiento } from './dominio/obra.js';

export {
  bloquearObraCompartida,
  exigir,
} from '../gastos-cliente/transiciones.js';

/** H11: crear, elegir y agendar solo con la obra Pendiente de inicio, En curso o Suspendida. */
export function exigirObraConMovimiento(o: { estado: EstadoObra }) {
  if (!admiteMovimiento(o.estado))
    throw new ErrorNegocio(
      'TRANSICION_INVALIDA',
      'La obra no admite terminaciones en este estado',
    );
}

/** H11: marcar la compra, en cualquier estado salvo Cancelada. */
export function exigirObraParaCompra(o: { estado: EstadoObra }) {
  if (!admiteCompra(o.estado))
    throw new ErrorNegocio(
      'TRANSICION_INVALIDA',
      'La obra está cancelada: no se marcan compras',
    );
}

/** La selección con `FOR UPDATE` y sus opciones; versión vieja: 409 SELECCION_MODIFICADA. */
export async function bloquearSeleccion(tx: Tx, id: string, version?: number) {
  await tx.$executeRaw`SELECT 1 FROM selecciones WHERE id = ${id}::uuid FOR UPDATE`;
  const s = await tx.seleccion.findUnique({
    where: { id },
    include: { opciones: { orderBy: { orden: 'asc' } } },
  });
  if (!s) throw new ErrorNegocio('NO_ENCONTRADO');
  if (version !== undefined && s.version !== version)
    throw new ErrorNegocio('SELECCION_MODIFICADA');
  return s;
}

/** La visita con `FOR UPDATE`; versión vieja: 409 VISITA_MODIFICADA. */
export async function bloquearVisita(tx: Tx, id: string, version?: number) {
  await tx.$executeRaw`SELECT 1 FROM visitas_compras WHERE id = ${id}::uuid FOR UPDATE`;
  const v = await tx.visitaCompras.findUnique({ where: { id } });
  if (!v) throw new ErrorNegocio('NO_ENCONTRADO');
  if (version !== undefined && v.version !== version)
    throw new ErrorNegocio('VISITA_MODIFICADA');
  return v;
}

/** Historial de la selección (Constitución IV). */
export function registrarCambio(
  tx: Tx,
  c: {
    seleccionId: string;
    de: EstadoSeleccion | null;
    a: EstadoSeleccion;
    usuarioId: string;
    opcionId?: string | null;
    estadoCompra?: EstadoCompraEleccion | null;
    motivo?: string | null;
  },
) {
  return tx.cambioSeleccion.create({
    data: {
      seleccionId: c.seleccionId,
      de: c.de,
      a: c.a,
      usuarioId: c.usuarioId,
      opcionId: c.opcionId ?? null,
      estadoCompra: c.estadoCompra ?? null,
      motivo: c.motivo ?? null,
    },
  });
}
