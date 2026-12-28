// Spec 011: esquemas de respuesta (OpenAPI) de caja chica. Solo pesos, sin
// campo de moneda (regla 5). Todos strictObject.
import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';

const pesos = z.string().regex(/^-?\d+\.\d{2}$/);
const dia = z.iso.date();
const instante = z.iso.datetime();
const medio = z.enum(['TRANSFERENCIA', 'EFECTIVO']);
const estadoGasto = z.enum(['CARGADO', 'APROBADO', 'RECHAZADO', 'REINTEGRADO']);
const persona = z.strictObject({
  id: z.uuid(),
  nombre: z.string(),
  apellido: z.string(),
});
const responsable = persona.extend({
  perfil: z.enum(['ARQUITECTA', 'ADMINISTRACION', 'DISENADOR']),
});
const obra = z.strictObject({
  id: z.uuid(),
  nombre: z.string(),
  estado: z.string(),
});

export const resumenFondo = esquema(
  'ResumenFondoCajaChica',
  z.strictObject({
    inicial: pesos,
    ampliado: pesos,
    asignado: pesos.describe('Monto inicial más las ampliaciones'),
    gastado: z.strictObject({
      CARGADO: pesos,
      APROBADO: pesos,
      RECHAZADO: pesos,
      REINTEGRADO: pesos,
      total: pesos,
    }),
    reintegrado: pesos,
    porReintegrar: pesos.describe('Gastos aprobados que esperan reintegro'),
    saldo: pesos.describe(
      'asignado + reintegrado − gastado.total (regla 4); negativo si el responsable puso plata propia',
    ),
  }),
  'Resumen del fondo de caja chica (regla 4, CA-5.1)',
);

export const gastoBase = z.strictObject({
  id: z.uuid(),
  concepto: z.string(),
  monto: pesos,
  fecha: dia,
  proveedor: z.string(),
  estado: estadoGasto,
  superaSaldo: z
    .boolean()
    .describe('Al cargarlo dejó el saldo negativo (CA-2.3)'),
  saldoTrasCarga: pesos,
  motivo: z.string().nullable(),
  cargadoPor: persona,
  revisadoPor: persona.nullable(),
  revisadoEn: instante.nullable(),
  reintegroId: z.uuid().nullable(),
  tieneRecibo: z.boolean(),
  version: z.number().int(),
});

const ampliacionBase = z.strictObject({
  id: z.uuid(),
  monto: pesos,
  fecha: dia,
  nota: z.string().nullable(),
  registradaPor: persona,
  tieneComprobante: z.boolean(),
});

export const reintegroBase = z.strictObject({
  id: z.uuid(),
  monto: pesos,
  medio,
  fecha: dia,
  gastoIds: z.array(z.uuid()),
  registradoPor: persona,
  tieneComprobante: z.boolean(),
});

export const rendicion = esquema(
  'RendicionCajaChica',
  z.strictObject({
    fondo: z.strictObject({
      id: z.uuid(),
      version: z.number().int(),
      obra,
      responsable,
      montoInicial: pesos,
      fecha: dia,
      tieneComprobante: z.boolean(),
      asignadoPor: persona,
    }),
    resumen: resumenFondo,
    ampliaciones: z.array(ampliacionBase),
    gastos: z.array(gastoBase),
    reintegros: z.array(reintegroBase),
    puedo: z
      .strictObject({
        cargarGasto: z.boolean(),
        aprobar: z.boolean(),
        reintegrar: z.boolean(),
        ampliar: z.boolean(),
        cambiarResponsable: z.boolean(),
      })
      .describe('Acciones permitidas al usuario, calculadas en el backend'),
  }),
  'Rendición del fondo de caja chica de una obra (CA-5.1, CA-5.2)',
);

export const fondos = esquema(
  'FondosCajaChica',
  z.array(
    z.strictObject({
      id: z.uuid(),
      obra,
      responsable,
      resumen: resumenFondo,
      pendientes: z.strictObject({
        porAprobar: z.number().int(),
        porReintegrar: z.number().int(),
      }),
    }),
  ),
  'Fondos de caja chica con su saldo por obra (CA-4.2)',
);

export const ampliacionRegistrada = esquema(
  'AmpliacionCajaChicaRegistrada',
  z.strictObject({ ampliacion: ampliacionBase, resumen: resumenFondo }),
  'Ampliación registrada y resumen actualizado del fondo (CA-1.2)',
);

export const responsablesPosibles = esquema(
  'ResponsablesCajaChica',
  z.array(responsable),
  'Usuarios que pueden ser responsables de un fondo (regla 6)',
);

export const gasto = esquema(
  'GastoCajaChica',
  gastoBase,
  'Gasto de caja chica (plan §6.4)',
);

export const gastoCargado = esquema(
  'GastoCajaChicaCargado',
  z.strictObject({ gasto: gastoBase, resumen: resumenFondo }),
  'Gasto cargado, con la advertencia superaSaldo, y resumen actualizado del fondo (CA-2.1, CA-2.3)',
);

export const pendientes = esquema(
  'PendientesCajaChica',
  z.array(
    z.strictObject({
      obra: z.strictObject({ id: z.uuid(), nombre: z.string() }),
      fondoId: z.uuid(),
      saldo: pesos,
      gastos: z.array(
        gastoBase.pick({
          id: true,
          concepto: true,
          monto: true,
          fecha: true,
          proveedor: true,
          superaSaldo: true,
          saldoTrasCarga: true,
          cargadoPor: true,
          version: true,
        }),
      ),
    }),
  ),
  'Gastos por obra: Cargado para la Arquitecta (CA-2.2), Aprobado por reintegrar para Administración (CA-4.1); el resto, vacío',
);

export const reintegroRegistrado = esquema(
  'ReintegroCajaChicaRegistrado',
  z.strictObject({ reintegro: reintegroBase, resumen: resumenFondo }),
  'Reintegro registrado y resumen actualizado del fondo (CA-4.1, CA-4.2)',
);
