import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';
import { fecha } from '../../common/openapi/enumeraciones.js';
import { franja, permiso, reglamento, servicios } from './ficha/esquemas.js';

const superficie = z
  .string()
  .regex(/^\d+\.\d{2}$/)
  .nullable()
  .describe('m², decimal exacto como texto');

export const archivoDeFicha = esquema(
  'ArchivoDeFicha',
  z.strictObject({
    id: z.uuid(),
    nombre: z.string(),
    mime: z.string(),
    bytes: z.number().int(),
    createdAt: fecha(),
  }),
);

/** Lo que el contratista ve de la obra (permisos §1: dirección y horarios). */
const parteContratista = {
  obraId: z.uuid(),
  direccion: z.string(),
  horariosPermitidos: z.array(franja),
  reglamento,
};

export const fichaParaContratista = esquema(
  'FichaParaContratista',
  z.strictObject(parteContratista),
);

export const fichaTecnica = esquema(
  'FichaTecnica',
  z.strictObject({
    ...parteContratista,
    superficieTotal: superficie,
    superficieIntervenir: superficie,
    tipoInmueble: z
      .enum(['DEPARTAMENTO', 'CASA', 'OFICINA', 'LOCAL'])
      .nullable(),
    piso: z.string().nullable(),
    ascensor: z.boolean().nullable(),
    estructura: z.string().nullable(),
    estadoPrevio: z.string().nullable(),
    servicios: servicios.nullable(),
    acopio: z.string().nullable(),
    gremios: z.array(z.string()),
    permisos: z.array(permiso),
    franjasRuido: z
      .array(franja)
      .nullable()
      .describe(
        'Franjas con ruido permitido (006): null = sin restricción, [] = nunca',
      ),
    mesesGarantia: z.number().int(),
    fotos: z
      .array(archivoDeFicha)
      .describe('Fotos y adjuntos del relevamiento'),
    adjuntos: z.array(archivoDeFicha),
    updatedAt: fecha(),
  }),
  'Ficha técnica completa (Arquitecta, Administración y el diseñador de la obra). El contratista recibe FichaParaContratista.',
);

export const historialFicha = esquema(
  'HistorialFicha',
  z.array(
    z.strictObject({
      id: z.uuid(),
      campo: z.string(),
      antes: z.unknown().nullable(),
      despues: z.unknown().nullable(),
      usuarioId: z.uuid(),
      fecha: fecha(),
    }),
  ),
);

export const estadoObra = esquema(
  'EstadoObra',
  z.enum([
    'PENDIENTE_DE_INICIO',
    'EN_CURSO',
    'SUSPENDIDA',
    'FINALIZADA',
    'EN_GARANTIA',
    'CERRADA',
    'CANCELADA',
  ]),
);

export const obra = esquema(
  'Obra',
  z.strictObject({
    id: z.uuid(),
    nombre: z.string(),
    clienteId: z.uuid(),
    presupuestoId: z.uuid(),
    estado: estadoObra,
    tieneDiseno: z
      .boolean()
      .describe('false = "sin diseño": no exige diseño aprobado para iniciar'),
    disenadorId: z.uuid().nullable(),
    mesesGarantia: z.number().int(),
    fechaInicio: fecha().nullable(),
    fechaFinEstimada: z.iso.date().nullable(),
    fechaFinReal: z.iso.date().nullable(),
    version: z.number().int(),
    createdAt: fecha(),
  }),
);

const persona = z.strictObject({
  id: z.uuid(),
  nombre: z.string(),
  apellido: z.string(),
});

export const equipoObra = esquema(
  'EquipoObra',
  z.strictObject({
    disenador: persona.nullable(),
    tieneDiseno: z.boolean(),
    contratistas: z
      .array(persona)
      .describe('Quienes tienen tareas en la obra (spec 007)'),
  }),
);

export const itemChecklist = esquema(
  'ItemChecklist',
  z.strictObject({
    id: z.uuid(),
    ambiente: z.string(),
    concepto: z.string(),
    medidas: z.string().nullable(),
    modelo: z.string().nullable(),
    fechaLimite: z.iso.date().nullable(),
    estado: z.enum(['PENDIENTE', 'COMPLETO']),
    foto: z.boolean().describe('Tiene foto: GET …/checklist/{item}/foto'),
    completadoEn: fecha().nullable(),
  }),
);

export const checklist = esquema(
  'Checklist',
  z.array(itemChecklist).describe('Por ambiente y en el orden de carga'),
);

export const condicionesInicio = esquema(
  'CondicionesInicio',
  z.strictObject({
    puedeIniciar: z.boolean(),
    condiciones: z.array(
      z.strictObject({
        codigo: z.enum([
          'SENA_VALIDADA',
          'CRONOGRAMA_ARMADO',
          'TAREAS_ASIGNADAS',
          'DISENO_APROBADO',
        ]),
        descripcion: z.string(),
        cumplida: z.boolean(),
        enlace: z.string().describe('Ruta de la web donde se resuelve'),
      }),
    ),
  }),
);

const importe = z.string().regex(/^-?\d+\.\d{2}$/);

export const devolucion = esquema(
  'Devolucion',
  z.strictObject({
    id: z.uuid(),
    numero: z.string().describe('DEV-AAAA-NNNN'),
    monto: importe,
    moneda: z.enum(['ARS', 'USD']),
    medio: z.enum(['TRANSFERENCIA', 'EFECTIVO']),
    fecha: z.iso.date(),
    registradaEn: fecha(),
  }),
);

export const liquidacion = esquema(
  'LiquidacionCancelacion',
  z.strictObject({
    id: z.uuid(),
    moneda: z.enum(['ARS', 'USD']),
    cobrado: importe,
    ejecutado: importe,
    comprometido: importe,
    gastos: importe,
    saldo: importe.describe(
      'Cobrado menos ejecutado, comprometido y gastos: positivo se devuelve, negativo se cobra',
    ),
    sentido: z.enum(['DEVOLVER', 'COBRAR', 'SALDADO']),
    estado: z.enum(['PROPUESTA', 'CONFIRMADA', 'SALDADA']),
    confirmadoEn: fecha().nullable(),
    cuotaId: z
      .uuid()
      .nullable()
      .describe('Cuota «Saldo por cancelación» si el cliente debe (T036)'),
    saldadaEn: fecha().nullable(),
    devolucion: devolucion.nullable(),
  }),
);

export const liquidaciones = esquema(
  'LiquidacionesCancelacion',
  z.array(liquidacion),
);

export const listaObras = esquema(
  'ListaObras',
  z.array(
    z.strictObject({
      id: z.uuid(),
      nombre: z.string(),
      estado: estadoObra,
      cliente: z.string().optional().describe('No lo ve el contratista'),
      fechaInicio: fecha().nullable(),
      fechaFinEstimada: z.iso.date().nullable(),
      avancePct: z.string().nullable().describe('Con la 007'),
    }),
  ),
);

const pestana = z.enum([
  'RESUMEN',
  'PRESUPUESTO',
  'DISENO',
  'CRONOGRAMA',
  'TAREAS',
  'FOTOS',
  'PAGOS',
  'MATERIALES',
  'INCIDENCIAS',
  'DOCUMENTOS',
  'CHAT',
]);

export const carpetaObra = esquema(
  'CarpetaObra',
  z.strictObject({
    obra: obra
      .partial({ clienteId: true, presupuestoId: true })
      .describe('El diseñador y el contratista no ven cliente ni presupuesto'),
    pestanas: z.array(pestana),
    resumen: z.strictObject({
      estado: estadoObra,
      avancePct: z.string().nullable(),
      fechaFinEstimada: z.iso.date().nullable(),
      proximosHitos: z.array(
        z.strictObject({
          tipo: z.literal('CUOTA'),
          concepto: z.string(),
          fecha: z.iso.date().nullable(),
          monto: importe,
          moneda: z.enum(['ARS', 'USD']),
        }),
      ),
      pendientes: z.strictObject({
        checklist: z
          .number()
          .int()
          .nullable()
          .describe('Ítems pendientes; null si el perfil no ve el checklist'),
      }),
      pagos: z
        .array(
          z.strictObject({
            moneda: z.enum(['ARS', 'USD']),
            total: importe,
            pagado: importe,
            ejecutado: importe,
          }),
        )
        .optional()
        .describe('Solo quienes leen el plan de cuotas'),
    }),
  }),
);

export const dashboard = esquema(
  'DashboardObras',
  z.strictObject({
    porEstado: z.record(estadoObra, z.number().int()),
    avancePromedioPct: z.string().nullable(),
    atrasadas: z.array(
      z.strictObject({
        id: z.uuid(),
        nombre: z.string(),
        fechaFinEstimada: z.iso.date().nullable(),
      }),
    ),
    incidenciasAbiertas: z
      .number()
      .int()
      .describe('Incidencias no cerradas (015 CA-2.3)'),
    cobrosVencidos: z.array(
      z.strictObject({
        moneda: z.enum(['ARS', 'USD']),
        cantidad: z.number().int(),
        monto: importe,
      }),
    ),
  }),
);

export const cambiosEstado = esquema(
  'CambiosEstadoObra',
  z.array(
    z.strictObject({
      id: z.uuid(),
      de: estadoObra.nullable().describe('null: el alta de la obra'),
      a: estadoObra,
      fecha: fecha(),
      motivo: z
        .string()
        .nullable()
        .describe('Al cliente, solo si la Arquitecta lo marcó visible'),
      visibleCliente: z.boolean().optional().describe('No lo ve el cliente'),
      usuarioId: z
        .uuid()
        .nullable()
        .optional()
        .describe('null: el sistema. No lo ve el cliente'),
    }),
  ),
);

export const totalesIniciadas = esquema(
  'TotalesObrasIniciadas',
  z.array(
    z.strictObject({
      moneda: z.enum(['ARS', 'USD']),
      obras: z.number().int(),
      total: importe,
    }),
  ),
);
