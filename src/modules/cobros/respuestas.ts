import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';
import { fecha } from '../../common/openapi/enumeraciones.js';
import {
  DisparadorCuota,
  EstadoComprobante,
  EstadoCuota,
  EstadoRecibo,
  MedioPago,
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
    disparadorTipo: z
      .enum(DisparadorCuota)
      .describe(
        'HITO_EVENTO: la habilita Administración al marcar el hito (RF-6)',
      ),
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

export const pago = esquema(
  'Pago',
  z.strictObject({
    id: z.uuid(),
    cuotaId: z.uuid(),
    monto,
    moneda: z.enum(Moneda),
    medio: z.enum(MedioPago),
    fechaAcreditacion: dia(),
    comprobanteIds: z.array(z.uuid()),
    adjuntoId: z.uuid().nullable(),
    registradoPorId: z.uuid(),
    createdAt: fecha(),
  }),
);

export const recibo = esquema(
  'Recibo',
  z.strictObject({
    id: z.uuid(),
    numero: z
      .string()
      .describe('Correlativo por año, por ejemplo REC-2026-0001'),
    pagoId: z.uuid(),
    estado: z.enum(EstadoRecibo),
    pdfDisponible: z
      .boolean()
      .describe('El PDF se genera en segundo plano después de emitirlo'),
    motivoAnulacion: z.string().nullable(),
    anuladoEn: fecha().nullable(),
    reemplazadoPorId: z.uuid().nullable(),
    createdAt: fecha(),
  }),
);

export const pagoRegistrado = esquema(
  'PagoRegistrado',
  z.strictObject({ cuota, pago, recibo }),
);

export const comprobanteParaRevisar = esquema(
  'ComprobanteParaRevisar',
  comprobante.extend({
    cuota,
    presupuesto: z.strictObject({
      id: z.uuid(),
      codigo: z.string(),
      objeto: z.string(),
    }),
    cliente: z.strictObject({ id: z.uuid(), nombre: z.string() }),
  }),
);

export const comprobantesParaRevisar = esquema(
  'ComprobantesParaRevisar',
  z.array(comprobanteParaRevisar),
);

export const recibos = esquema('Recibos', z.array(recibo));

export const reciboAnulado = esquema(
  'ReciboAnulado',
  z.strictObject({ anulado: recibo, nuevo: recibo }),
);

const formaCuota = z.strictObject({
  monto,
  disparadorTipo: z.enum(DisparadorCuota),
  disparadorValor: z.record(z.string(), z.unknown()).nullable(),
});

export const planEnCurso = esquema(
  'PlanEnCurso',
  z.strictObject({
    presupuestoId: z.uuid(),
    version: z.number().int().describe('Versión del plan (0 = la aceptada)'),
    cuotas: z.array(
      formaCuota.extend({
        id: z.uuid(),
        numero: z.number().int(),
        concepto: z.string(),
        estado: estadoCuota,
        editable: z.boolean().describe('false si está pagada o en validación'),
      }),
    ),
  }),
);

export const historialPlan = esquema(
  'HistorialPlan',
  z.array(
    z.strictObject({
      version: z.number().int(),
      usuarioId: z.uuid(),
      fecha: fecha(),
      cambios: z.array(
        z.strictObject({
          numero: z.number().int(),
          antes: formaCuota.nullable().describe('null = cuota nueva'),
          despues: formaCuota.nullable().describe('null = cuota quitada'),
        }),
      ),
    }),
  ),
);

export const morosos = esquema(
  'Morosos',
  z.array(
    z.strictObject({
      cuota,
      diasDeAtraso: z.number().int(),
      presupuesto: z.strictObject({
        id: z.uuid(),
        codigo: z.string(),
        objeto: z.string(),
      }),
      cliente: z.strictObject({ id: z.uuid(), nombre: z.string() }),
    }),
  ),
);

export const ejecutadoVsPagado = esquema(
  'EjecutadoVsPagado',
  z.strictObject({
    presupuestoId: z.uuid(),
    moneda: z.enum(Moneda),
    total: monto,
    pagado: monto.describe('Suma de las cuotas pagadas'),
    pagadoPct: z.string(),
    ejecutadoPct: z
      .string()
      .nullable()
      .describe('Avance certificado (spec 007); null mientras no exista'),
    diferenciaPct: z.string().nullable().describe('Pagado − ejecutado'),
    umbralPct: z.number(),
    alerta: z.boolean(),
  }),
);

export const cuentaBancariaEstudio = esquema(
  'CuentaBancariaEstudio',
  cuentaBancaria.extend({
    id: z.uuid(),
    moneda: z.enum(Moneda),
    activa: z.boolean(),
  }),
);

export const cuentasBancarias = esquema(
  'CuentasBancariasEstudio',
  z.array(cuentaBancariaEstudio),
);

export const clientesDeCuenta = esquema(
  'ClientesDeCuenta',
  z.array(z.strictObject({ id: z.uuid(), nombre: z.string() })),
);

export const estadoDeCuenta = esquema(
  'EstadoDeCuenta',
  z.strictObject({
    clienteId: z.uuid(),
    devoluciones: z
      .array(
        z.strictObject({
          id: z.uuid(),
          obraId: z.uuid(),
          numero: z.string(),
          monto,
          moneda: z.enum(Moneda),
          medio: z.enum(['TRANSFERENCIA', 'EFECTIVO']),
          fecha: z.iso.date(),
        }),
      )
      .describe('Saldos devueltos por obras canceladas (005, T036)'),
    presupuestos: z.array(
      z.strictObject({
        id: z.uuid(),
        codigo: z.string(),
        objeto: z.string(),
        moneda: z.enum(Moneda),
        obraId: z.uuid().nullable(),
        cuotas: z.array(
          cuota.extend({
            comprobantes: z.array(comprobante),
            pago: pago.nullable(),
            recibos: z.array(recibo).describe('También los anulados'),
          }),
        ),
      }),
    ),
    saldos: z
      .array(
        z.strictObject({
          moneda: z.enum(Moneda),
          total: monto,
          pagado: monto,
          pendiente: monto,
        }),
      )
      .describe('Por moneda, sin conversión (CA-10.1)'),
  }),
);
