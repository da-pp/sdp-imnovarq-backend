// Spec 014 (plan §6.8): esquemas de respuesta (OpenAPI) de encargos por rol.
// Montos en texto con dos decimales; todos strictObject.
import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';

const monto = z.string().regex(/^-?\d+\.\d{2}$/);
const dia = z.iso.date();
const instante = z.iso.datetime();
const moneda = z.enum(['ARS', 'USD']);
const estado = z.enum(['EN_FABRICACION', 'ENTREGADO']);
const montoMoneda = z.strictObject({ moneda, monto });

const plano = z
  .strictObject({ archivoId: z.uuid(), nombre: z.string(), mime: z.string() })
  .nullable()
  .describe('Plano de referencia de la partida (N-072)');

const textos = {
  numero: z.number().int(),
  titulo: z.string(),
  vinietas: z.array(z.string()),
  incluye: z.array(z.string()),
  noIncluye: z.array(z.string()),
};

const documento = z.strictObject({
  id: z.uuid(),
  tipo: z.enum(['PLANO', 'ESPECIFICACION']),
  titulo: z.string(),
  archivo: z.strictObject({
    id: z.uuid(),
    nombre: z.string(),
    mime: z.string(),
  }),
  subidoEn: instante,
  reemplazado: z.boolean().describe('Tiene un documento que lo reemplaza'),
  reemplazaId: z.uuid().nullable(),
});

const estadoCuota = z.enum([
  'PROGRAMADA',
  'HABILITADA',
  'EN_VALIDACION',
  'PAGADA',
  'VENCIDA',
  'ANULADA',
]);

const encargoEstudioBase = z.strictObject({
  id: z.uuid(),
  titulo: z.string(),
  esAdicional: z.boolean(),
  presupuesto: z.strictObject({ id: z.uuid(), codigo: z.string() }),
  moneda,
  estado,
  proveedor: z
    .strictObject({
      id: z.uuid(),
      nombre: z.string(),
      cuit: z.string().nullable(),
      estado: z.enum(['ACTIVO', 'INACTIVO']),
    })
    .nullable(),
  plazo: z.strictObject({
    dias: z.number().int().nullable(),
    fecha: dia.nullable(),
  }),
  fechaAnticipo: dia,
  fechaEstimada: dia.nullable().describe('null: a confirmar (H3)'),
  entrega: z.strictObject({
    fecha: dia.nullable(),
    entregado: z.boolean(),
    desde: z.string().nullable(),
    hasta: z.string().nullable(),
    entregadoEn: instante.nullable(),
    entregadoDia: dia.nullable(),
  }),
  partidas: z.array(
    z.strictObject({
      id: z.uuid(),
      ...textos,
      precio: monto,
      costo: monto.describe('Solo la Arquitecta (CA-1.2)'),
      plano,
    }),
  ),
  cuotas: z.array(
    z.strictObject({
      id: z.uuid(),
      numero: z.number().int(),
      concepto: z.string(),
      monto,
      moneda,
      estado: estadoCuota,
      disparadorTipo: z.string(),
      disparador: z.string(),
      hito: z.string().nullable(),
      fechaPrevista: dia.nullable(),
      version: z.number().int(),
      puedoMarcarHito: z
        .boolean()
        .describe('Hito de evento programado y permiso de la 004 (CA-3.1)'),
    }),
  ),
  totales: z.strictObject({
    precio: monto.describe('Partidas aceptadas'),
    cobrado: z.array(montoMoneda),
    saldo: z.array(montoMoneda),
  }),
  pagosProveedor: z.array(
    z.strictObject({
      id: z.uuid(),
      monto,
      moneda,
      fecha: dia,
      medio: z.enum(['TRANSFERENCIA', 'EFECTIVO']),
      notas: z.string().nullable(),
      estado: z.enum(['REGISTRADO', 'ANULADO']),
      motivoAnulacion: z.string().nullable(),
      anuladoEn: instante.nullable(),
      version: z.number().int(),
    }),
  ),
  pagado: z.array(montoMoneda).describe('Pagado vigente al proveedor'),
  margen: z
    .strictObject({
      presupuestado: z.strictObject({
        moneda,
        precio: monto,
        costo: monto,
        monto,
        porcentaje: z.string().nullable(),
      }),
      real: z.array(
        z.strictObject({
          moneda,
          cobrado: monto,
          pagado: monto,
          margen: monto,
        }),
      ),
    })
    .describe('Solo la Arquitecta (CA-5.2)'),
  instalaciones: z.array(
    z.strictObject({
      tareaId: z.uuid(),
      titulo: z.string(),
      inicio: dia.nullable(),
      fin: dia.nullable(),
      origen: z.enum(['PARTIDA', 'MANUAL']),
    }),
  ),
  documentos: z.array(documento),
  historial: z.array(
    z.strictObject({
      de: estado.nullable(),
      a: estado,
      fechaAnterior: dia.nullable(),
      fechaNueva: dia.nullable(),
      motivo: z.string().nullable(),
      usuarioId: z.uuid().nullable(),
      en: instante,
    }),
  ),
  puedo: z.strictObject({
    reprogramar: z.boolean(),
    recibir: z.boolean(),
    cambiarProveedor: z.boolean(),
    vincularInstalacion: z.boolean(),
    subirDocumento: z.boolean(),
    registrarPago: z.boolean(),
    anularPago: z.boolean(),
    marcarHito: z.boolean(),
  }),
  version: z.number().int(),
});

export const encargoEstudio = esquema(
  'EncargoEstudio',
  encargoEstudioBase,
  'Encargo para la Arquitecta, con costo y margen (CA-1.2, CA-5.2)',
);

/** T019 (R7): lo mismo que la Arquitecta, sin costo ni margen. */
export const encargoAdministracion = esquema(
  'EncargoAdministracion',
  encargoEstudioBase.omit({ margen: true }).extend({
    partidas: z.array(
      encargoEstudioBase.shape.partidas.element.omit({ costo: true }),
    ),
  }),
  'Encargo para Administración: sin costo ni margen (CA-1.2, CA-5.1)',
);

/** Respuesta de las acciones que hacen la Arquitecta o Administración. */
export const encargoDelEstudio = esquema(
  'EncargoDelEstudio',
  z.union([encargoEstudio, encargoAdministracion]),
  'El encargo para la Arquitecta (con costo y margen) o Administración (sin ellos)',
);

export const encargoCliente = esquema(
  'EncargoCliente',
  z.strictObject({
    id: z.uuid(),
    titulo: z.string(),
    moneda,
    estado,
    fechaEstimada: dia.nullable(),
    entrega: z.strictObject({ fecha: dia.nullable(), entregado: z.boolean() }),
    partidas: z.array(z.strictObject({ ...textos, precio: monto, plano })),
    cuotas: z.array(
      z.strictObject({
        numero: z.number().int(),
        concepto: z.string(),
        monto,
        estado: estadoCuota,
        disparador: z.string(),
        fechaPrevista: dia.nullable(),
      }),
    ),
    pagado: z.array(montoMoneda),
    saldo: z.array(montoMoneda),
    documentos: z.array(documento),
  }),
  'Encargo para el titular y sus contactos: sin costo, proveedor ni pagos al proveedor (CA-2.3)',
);

export const encargoDisenador = esquema(
  'EncargoDisenador',
  z.strictObject({
    id: z.uuid(),
    titulo: z.string(),
    estado,
    fechaEstimada: dia.nullable(),
    entrega: z.strictObject({ fecha: dia.nullable() }),
    partidas: z.array(z.strictObject({ ...textos, plano })),
    documentos: z.array(documento),
  }),
  'Encargo para el Diseñador de la obra: sin montos ni cuotas (CA-4.2)',
);

export const encargoSegunRol = esquema(
  'EncargoSegunRol',
  z.union([
    encargoEstudio,
    encargoAdministracion,
    encargoCliente,
    encargoDisenador,
  ]),
  'La vista del encargo según el rol (plan §6.8)',
);

export const encargosDeObra = esquema(
  'EncargosDeObra',
  z.strictObject({
    obra: z.strictObject({
      id: z.uuid(),
      nombre: z.string(),
      estado: z.string(),
    }),
    encargos: z.array(encargoSegunRol),
  }),
  'Encargos de la obra con la vista del rol (plan §6.5)',
);

export const documentoEncargo = esquema(
  'DocumentoEncargo',
  documento,
  'Plano o especificación del encargo (CA-4.1)',
);

const pagoBase = z.strictObject({
  id: z.uuid(),
  monto,
  moneda,
  fecha: dia,
  medio: z.enum(['TRANSFERENCIA', 'EFECTIVO']),
  notas: z.string().nullable(),
  estado: z.enum(['REGISTRADO', 'ANULADO']),
  motivoAnulacion: z.string().nullable(),
  anuladoEn: instante.nullable(),
  version: z.number().int(),
});

export const pagoProveedor = esquema(
  'PagoProveedorEncargo',
  pagoBase,
  'Pago al proveedor del encargo (CA-5.1)',
);

export const pagoProveedorConResumen = esquema(
  'PagoProveedorConResumen',
  z.strictObject({
    pago: pagoProveedor,
    resumen: z.strictObject({
      cobrado: z.array(montoMoneda),
      pagado: z.array(montoMoneda).describe('Pagado vigente al proveedor'),
    }),
  }),
  'Pago al proveedor con lo cobrado y lo pagado por moneda (CA-5.1)',
);

export const planosEncargoTarea = esquema(
  'PlanosEncargoTarea',
  z.array(
    z.strictObject({
      encargoId: z.uuid(),
      titulo: z.string(),
      planos: z.array(
        z.strictObject({
          archivoId: z.uuid(),
          titulo: z.string(),
          origen: z.enum(['DOCUMENTO', 'PARTIDA']),
        }),
      ),
    }),
  ),
  'Planos de los encargos de la tarea de instalación del contratista, sin especificaciones ni montos (CA-4.2)',
);
