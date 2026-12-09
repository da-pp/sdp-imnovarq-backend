import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';
import { fecha } from '../../common/openapi/enumeraciones.js';
import {
  EstadoComprobante,
  EstadoCuota,
  Moneda,
} from '../../generated/prisma/enums.js';
import { monto } from '../catalogo/respuestas.js';

const dia = () => z.iso.date();

export const estadoCuota = esquema('EstadoCuota', z.enum(EstadoCuota));
export const estadoComprobante = esquema(
  'EstadoComprobante',
  z.enum(EstadoComprobante),
);

export const cuota = esquema(
  'Cuota',
  z.strictObject({
    id: z.uuid(),
    presupuestoId: z.uuid(),
    obraId: z.uuid().nullable(),
    numero: z.number().int(),
    concepto: z.string(),
    monto,
    moneda: z.enum(Moneda),
    estado: estadoCuota,
    esSena: z.boolean(),
    fechaPrevista: dia().nullable().describe('Vencimiento, si tiene fecha'),
    habilitadaEn: fecha().nullable(),
    pagadaEn: fecha().nullable(),
    version: z
      .number()
      .int()
      .describe('Para el bloqueo optimista al validar o editar'),
  }),
);

export const cuentaBancaria = esquema(
  'CuentaBancariaParaTransferir',
  z.strictObject({
    banco: z.string(),
    titular: z.string(),
    cuit: z.string(),
    cbu: z.string().nullable(),
    alias: z.string().nullable(),
  }),
);

export const datosTransferencia = esquema(
  'DatosTransferencia',
  z.strictObject({
    cuota,
    cuentas: z
      .array(cuentaBancaria)
      .describe('Cuentas activas del estudio en la moneda de la cuota'),
  }),
);

export const comprobante = esquema(
  'Comprobante',
  z.strictObject({
    id: z.uuid(),
    cuotaId: z.uuid(),
    subidoPorId: z.uuid(),
    montoDeclarado: monto,
    fecha: dia(),
    archivoId: z.uuid(),
    estado: estadoComprobante,
    motivoRechazo: z.string().nullable(),
    revisadoPorId: z.uuid().nullable(),
    revisadoEn: fecha().nullable(),
    createdAt: fecha(),
  }),
);
