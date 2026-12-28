// Spec 014 (H7, plan §6.5): programar y reprogramar la entrega con la obra
// Pendiente de inicio, En curso o Suspendida; recibir, vincular la instalación
// y subir documentos en cualquier estado salvo Cancelada; los pagos al
// proveedor en cualquier estado (la plata salió, como N-017). Puro.
import type { EstadoObra } from '../../../generated/prisma/enums.js';

export const ESTADOS_CON_ENTREGA = [
  'PENDIENTE_DE_INICIO',
  'EN_CURSO',
  'SUSPENDIDA',
] as const satisfies readonly EstadoObra[];

export const admiteReprogramar = (estado: EstadoObra) =>
  (ESTADOS_CON_ENTREGA as readonly string[]).includes(estado);

const noCancelada = (estado: EstadoObra) => estado !== 'CANCELADA';

export const admiteRecibir = noCancelada;
export const admiteInstalacion = noCancelada;
export const admiteDocumentos = noCancelada;

export const admitePagoProveedor = (_estado: EstadoObra) => true;
