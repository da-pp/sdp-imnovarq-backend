// Spec 012 (plan §6.7): esquemas de respuesta (OpenAPI) de la cuenta del
// cliente. Montos como texto con dos decimales; todos strictObject.
import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';

const monto = z.string().regex(/^-?\d+\.\d{2}$/);
const dia = z.iso.date();
const instante = z.iso.datetime();
const moneda = z.enum(['ARS', 'USD']);
const modalidad = z.enum(['CUENTA_CORRIENTE', 'FONDO_ANTICIPADO']);
const obra = z.strictObject({
  id: z.uuid(),
  nombre: z.string(),
  estado: z.string(),
});

export const resumenCuenta = esquema(
  'ResumenCuentaCliente',
  z.strictObject({
    acreditado: monto.describe('Pagos y depósitos validados'),
    devuelto: monto.describe('Devoluciones del estudio (H8)'),
    gastado: monto.describe('Gastos Cargado, Aceptado y Pagado'),
    saldo: monto.describe(
      'acreditado − devuelto − gastado: positivo a favor del cliente, negativo en contra',
    ),
    sentido: z.enum(['A_FAVOR', 'EN_CONTRA', 'CERO']),
    porAceptar: z.number().int().describe('Gastos sin ticket por aceptar'),
    porAprobar: z.number().int().describe('Solicitudes por aprobar'),
    porValidar: z.number().int().describe('Comprobantes subidos sin revisar'),
    minimo: monto
      .nullable()
      .describe('Mínimo del fondo (H7); null en cuenta corriente'),
    bajoMinimo: z.boolean(),
  }),
  'Resumen de la cuenta del cliente en una moneda (plan §6.7)',
);

const cuentaBase = z.strictObject({
  id: z.uuid(),
  version: z.number().int(),
  moneda,
  modalidad,
  umbral: monto.describe('Umbral efectivo de aprobación previa'),
  umbralPorDefecto: z.boolean(),
  minimoReposicion: monto.describe('Mínimo efectivo del fondo'),
  minimoPorDefecto: z.boolean(),
  bajoMinimo: z.boolean(),
  resumen: resumenCuenta,
});

export const cuenta = esquema(
  'CuentaCliente',
  cuentaBase,
  'Cuenta del cliente por obra y moneda, con el umbral y el mínimo efectivos (CA-1.1)',
);

export const solicitudBase = z.strictObject({
  id: z.uuid(),
  cuentaId: z.uuid(),
  concepto: z.string(),
  proveedor: z.string().nullable(),
  montoEstimado: monto,
  nota: z.string().nullable(),
  estado: z.enum(['POR_APROBAR', 'APROBADA', 'RECHAZADA']),
  motivo: z.string().nullable(),
  respondidaEn: instante.nullable(),
  gastoId: z.uuid().nullable().describe('Gasto que la usó (una sola vez)'),
  version: z.number().int(),
});

export const gastoBase = z.strictObject({
  id: z.uuid(),
  cuentaId: z.uuid(),
  origen: z.enum(['MANUAL', 'COMPRA_MATERIAL']),
  concepto: z.string(),
  proveedor: z.string(),
  monto,
  montoEstimado: monto
    .nullable()
    .describe('Monto estimado de la solicitud aprobada, si vino de una'),
  fecha: dia,
  aNombreDe: z.enum(['CLIENTE', 'ESTUDIO']).nullable(),
  estado: z.enum([
    'CARGADO',
    'PENDIENTE_ACEPTACION',
    'ACEPTADO',
    'RECHAZADO',
    'PAGADO',
  ]),
  tieneTicket: z.boolean(),
  motivo: z.string().nullable(),
  aceptadoEn: instante.nullable(),
  rechazadoEn: instante.nullable(),
  pagadoEn: instante.nullable(),
  cargadoEn: instante,
  version: z.number().int(),
});

export const movimientoBase = z.strictObject({
  id: z.uuid(),
  cuentaId: z.uuid(),
  tipo: z.enum(['PAGO_SALDO', 'DEPOSITO', 'DEVOLUCION']),
  estado: z.enum(['SUBIDO', 'VALIDADO', 'RECHAZADO']),
  montoDeclarado: monto,
  monto: monto.nullable().describe('Monto acreditado al validar'),
  fecha: dia,
  fechaAcreditacion: dia.nullable(),
  medio: z.enum(['TRANSFERENCIA', 'EFECTIVO']),
  motivo: z.string().nullable(),
  recibo: z
    .strictObject({ numero: z.string(), emitidoEn: instante })
    .nullable(),
  tieneComprobante: z.boolean(),
  version: z.number().int(),
});

export const vistaCuenta = esquema(
  'VistaCuentaCliente',
  z.strictObject({
    obra,
    cuentas: z.array(cuentaBase),
    solicitudes: z.array(solicitudBase),
    gastos: z.array(gastoBase),
    movimientos: z.array(movimientoBase),
    historial: z.array(
      z.strictObject({
        id: z.uuid(),
        cuentaId: z.uuid(),
        detalle: z
          .record(z.string(), z.unknown())
          .describe(
            '{modalidad?, umbral?, minimoReposicion?}: cada uno {de, a}',
          ),
        fecha: instante,
      }),
    ),
    liquidada: z
      .boolean()
      .describe(
        'Saldo cero en todas las monedas, sin comprobantes por validar ni gastos por aceptar (H9)',
      ),
    puedo: z
      .strictObject({
        configurar: z.boolean(),
        solicitar: z.boolean(),
        cargarGasto: z.boolean(),
        decidir: z.boolean(),
        pagar: z.boolean(),
        validar: z.boolean(),
        registrarPago: z.boolean(),
        devolver: z.boolean(),
      })
      .describe('Acciones permitidas al usuario, calculadas en el backend'),
  }),
  'Cuentas del cliente de una obra con solicitudes, gastos, movimientos e historial (CA-4.1)',
);

export const cuentasEstudio = esquema(
  'CuentasClienteEstudio',
  z.array(
    z.strictObject({
      id: z.uuid(),
      obra,
      cliente: z.strictObject({ nombre: z.string() }),
      moneda,
      modalidad,
      resumen: resumenCuenta,
    }),
  ),
  'Cuentas del cliente de todas las obras, con su saldo (plan §6.1)',
);

export const solicitudConResumen = esquema(
  'SolicitudGastoClienteConResumen',
  z.strictObject({ solicitud: solicitudBase, resumen: resumenCuenta }),
  'Solicitud de aprobación y resumen actualizado de la cuenta (RF-3)',
);

export const gastoConResumen = esquema(
  'GastoClienteConResumen',
  z.strictObject({ gasto: gastoBase, resumen: resumenCuenta }),
  'Gasto del cliente y resumen actualizado de la cuenta (RF-2)',
);

export const movimientoConResumen = esquema(
  'MovimientoCuentaClienteConResumen',
  z.strictObject({ movimiento: movimientoBase, resumen: resumenCuenta }),
  'Pago, depósito o devolución y resumen actualizado de la cuenta (RF-4, RF-5)',
);

export const comprobantesCuenta = esquema(
  'ComprobantesCuentaCliente',
  z.array(
    z.strictObject({
      movimiento: movimientoBase,
      cuenta: z.strictObject({ id: z.uuid(), moneda, modalidad }),
      obra,
      cliente: z.strictObject({ nombre: z.string() }),
      resumen: resumenCuenta,
    }),
  ),
  'Comprobantes de pagos y depósitos de la cuenta del cliente para Administración (plan §6.5)',
);
