// Spec 012: cuerpos de la cuenta del cliente (plan §6). Montos como texto con
// hasta dos decimales (regex de cobros/comprobantes/esquemas.ts); la moneda
// la da la cuenta, nunca el cuerpo.
import { z } from 'zod';

const id = z.uuid();
const dia = z.iso.date();
const version = z.number().int().min(0);
const MONTO = /^\d{1,12}(\.\d{1,2})?$/;
/** Mayor a cero. */
const monto = z
  .string()
  .trim()
  .regex(MONTO, 'monto con hasta 2 decimales')
  .refine((m) => /[1-9]/.test(m), 'tiene que ser mayor a cero');
/** Cero o más. */
const montoOCero = z
  .string()
  .trim()
  .regex(MONTO, 'monto con hasta 2 decimales');
const idDelCliente = id.describe(
  'Id generado en el cliente (UUID). Con el mismo id y el mismo cuerpo, el alta devuelve el registro existente (200); con otro cuerpo, 409 ID_EN_USO',
);
const texto = (max: number) => z.string().trim().min(1).max(max);
const motivo = z.string().trim().min(1).max(2000);

export const moneda = z.enum(['ARS', 'USD']);
export type MonedaCuenta = z.infer<typeof moneda>;

/** PUT /obras/:obraId/cuenta-cliente/:moneda (CA-1.1, CA-1.2, regla 6). */
export const configuracionCuenta = z.strictObject({
  modalidad: z.enum(['CUENTA_CORRIENTE', 'FONDO_ANTICIPADO']),
  umbral: monto
    .nullable()
    .describe(
      'Umbral de aprobación previa de la obra; null usa el valor por defecto de la moneda',
    ),
  minimoReposicion: montoOCero
    .nullable()
    .describe(
      'Mínimo del fondo; null usa el porcentaje del último depósito validado',
    ),
  version: version
    .optional()
    .describe('Obligatoria para actualizar una cuenta existente'),
});
export type ConfiguracionCuenta = z.infer<typeof configuracionCuenta>;

/** POST /cuentas-cliente/:cuentaId/solicitudes (CA-3.1). */
export const nuevaSolicitud = z.strictObject({
  id: idDelCliente,
  concepto: texto(200),
  montoEstimado: monto,
  proveedor: texto(200).optional(),
  nota: texto(500).optional(),
});
export type NuevaSolicitud = z.infer<typeof nuevaSolicitud>;

/** POST /cuentas-cliente/:cuentaId/gastos (CA-2.1–CA-2.3, CA-3.1). */
export const nuevoGasto = z.strictObject({
  id: idDelCliente,
  concepto: texto(200),
  proveedor: texto(200),
  monto,
  fecha: dia,
  aNombreDe: z.enum(['CLIENTE', 'ESTUDIO']),
  ticketId: id
    .optional()
    .describe(
      'Foto o PDF subido por tus (gastos-cliente-ticket, entidadId = obra); sin ticket el gasto queda Pendiente de aceptación',
    ),
  solicitudId: id
    .optional()
    .describe('Solicitud aprobada y sin usar de esta cuenta'),
});
export type NuevoGasto = z.infer<typeof nuevoGasto>;

/** Aprobar una solicitud o aceptar un gasto (CA-4.2). */
export const decision = z.strictObject({ version });
export type Decision = z.infer<typeof decision>;

/** Rechazar una solicitud o un gasto: motivo obligatorio (H3, CA-2.5). */
export const rechazo = z.strictObject({ version, motivo });
export type Rechazo = z.infer<typeof rechazo>;

/** GET /gastos-cliente/:id/ticket?miniatura=true. */
export const filtroTicket = z.strictObject({
  miniatura: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true')
    .describe(
      'La miniatura WebP de la foto (404 mientras se genera o si es PDF)',
    ),
});
export type FiltroTicket = z.infer<typeof filtroTicket>;
