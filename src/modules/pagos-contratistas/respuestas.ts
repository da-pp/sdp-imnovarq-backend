// Spec 010: esquemas de respuesta (OpenAPI) de pagos, anticipos y mis cobros.
// Solo pesos, sin campo de moneda (regla 6).
import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';

const pesos = z.string().regex(/^-?\d+\.\d{2}$/);
const dia = z.iso.date();
const instante = z.iso.datetime();
const medio = z.enum(['TRANSFERENCIA', 'EFECTIVO']);
const obra = z.strictObject({ id: z.uuid(), nombre: z.string() });
const tareaCorta = z.strictObject({ id: z.uuid(), titulo: z.string() });
const persona = z.strictObject({
  id: z.uuid(),
  nombre: z.string(),
  apellido: z.string(),
});

const anticipoPendiente = z.strictObject({
  id: z.uuid(),
  obra,
  tarea: tareaCorta.nullable(),
  monto: pesos,
  saldo: pesos,
  fecha: dia,
});

export const aPagar = esquema(
  'APagarPorContratista',
  z.array(
    z.strictObject({
      contratista: persona.extend({ estado: z.string() }),
      cuenta: z
        .strictObject({
          banco: z.string().nullable(),
          cbu: z.string().nullable(),
          alias: z.string().nullable(),
          cambioPendiente: z
            .boolean()
            .describe('Hay un cambio de CBU sin confirmar (CA-4.2)'),
        })
        .nullable()
        .describe('Cuenta confirmada del legajo; null si no tiene legajo'),
      tareas: z.array(
        z.strictObject({
          tareaId: z.uuid(),
          titulo: z.string(),
          obra,
          monto: pesos,
          aprobadaEn: instante.nullable(),
        }),
      ),
      total: pesos,
      anticipos: z.array(anticipoPendiente),
    }),
  ),
  'Tareas Aprobada a pagar por contratista, con la cuenta confirmada y los anticipos con saldo (CA-8.1)',
);

export const propuesta = esquema(
  'PropuestaPagoContratista',
  z.strictObject({
    totalTareas: pesos,
    descuentos: z.array(
      z.strictObject({ anticipoId: z.uuid(), monto: pesos, saldo: pesos }),
    ),
    monto: pesos,
  }),
  'Descuentos de anticipos propuestos para un pago (CA-9.2)',
);

const pagoBase = z.strictObject({
  id: z.uuid(),
  contratista: persona,
  totalTareas: pesos,
  totalDescontado: pesos,
  monto: pesos.describe('Total de las tareas menos los anticipos descontados'),
  medio,
  fecha: dia,
  tieneComprobante: z.boolean(),
  cuentaDestino: z
    .strictObject({ cbu: z.string().nullable(), alias: z.string().nullable() })
    .nullable()
    .optional()
    .describe(
      'Copia de la cuenta confirmada al pagar por transferencia; solo para Administración',
    ),
  registradoPor: z.uuid(),
  registradoEn: instante,
  tareas: z.array(
    z.strictObject({
      tareaId: z.uuid(),
      titulo: z.string(),
      obra,
      monto: pesos,
      descontado: pesos,
    }),
  ),
  descuentos: z.array(
    z.strictObject({ anticipoId: z.uuid(), tareaId: z.uuid(), monto: pesos }),
  ),
});

export const pago = esquema(
  'PagoContratista',
  pagoBase,
  'Pago a un contratista (CA-8.2, CA-8.3)',
);
export const pagos = esquema(
  'PagosContratista',
  z.array(pagoBase),
  'Pagos a contratistas',
);

const anticipoBase = z.strictObject({
  id: z.uuid(),
  contratista: persona,
  obra,
  tarea: tareaCorta.nullable(),
  monto: pesos,
  saldo: pesos,
  medio,
  fecha: dia,
  nota: z.string().nullable(),
  tieneComprobante: z.boolean(),
  registradoPor: z.uuid(),
  registradoEn: instante,
});

export const anticipo = esquema(
  'Anticipo',
  anticipoBase,
  'Anticipo a un contratista (CA-9.1)',
);
export const anticipos = esquema(
  'Anticipos',
  z.array(anticipoBase),
  'Anticipos a contratistas',
);

export const misCobros = esquema(
  'MisCobros',
  z.strictObject({
    tareas: z.array(
      z.strictObject({
        tareaId: z.uuid(),
        titulo: z.string(),
        obra,
        estado: z.string(),
        aprobado: pesos,
        anticipos: pesos.describe(
          'Descontado en su pago o, sin pagar, saldo de los anticipos de la tarea',
        ),
        pagado: pesos,
        saldo: pesos.describe('aprobado - anticipos - pagado, nunca negativo'),
        pagoId: z.uuid().nullable(),
      }),
    ),
    anticipos: z.array(
      anticipoPendiente.extend({ medio, tieneComprobante: z.boolean() }),
    ),
    pagos: z.array(
      z.strictObject({
        id: z.uuid(),
        fecha: dia,
        medio,
        totalTareas: pesos,
        totalDescontado: pesos,
        monto: pesos,
        tieneComprobante: z.boolean(),
        tareaIds: z.array(z.uuid()),
      }),
    ),
  }),
  'Mis cobros del contratista, por tarea (CA-10.1)',
);
