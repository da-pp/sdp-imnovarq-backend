// Spec 007: esquemas de respuesta (OpenAPI) de tareas y evidencias.
import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';

export const plano = esquema(
  'PlanoDeTarea',
  z.strictObject({
    id: z.uuid(),
    nombre: z.string(),
    mime: z.string(),
    bytes: z.number().int(),
    createdAt: z.iso.datetime(),
  }),
  'Plano adjunto a una tarea (CA-1.2)',
);

export const planos = esquema(
  'PlanosDeTarea',
  z.array(plano),
  'Planos de una tarea',
);

const estadoTarea = z.enum([
  'PLANIFICADA',
  'ASIGNADA',
  'ACEPTADA',
  'RECHAZADA',
  'EN_CURSO',
  'BLOQUEADA',
  'EN_REVISION',
  'CON_CORRECCIONES',
  'APROBADA',
  'PAGADA',
  'CANCELADA',
]);

export const resultadoEnvio = esquema(
  'ResultadoEnvioAsignaciones',
  z.strictObject({
    enviadas: z.array(
      z.strictObject({ tareaId: z.uuid(), contratistaId: z.uuid() }),
    ),
    noEnviadas: z.array(
      z.strictObject({
        tareaId: z.uuid(),
        motivo: z.enum([
          'SIN_CONTRATISTA',
          'YA_ENVIADA',
          'CONTRATISTA_INACTIVO',
          'CONTRATISTA_NO_HABILITADO',
          'CONFLICTO_CONTRATISTA',
        ]),
        detalle: z.unknown().optional(),
      }),
    ),
    habilitacionVerificada: z
      .boolean()
      .describe(
        'false = ART y seguro sin verificar hasta la spec 010 (CA-2.2)',
      ),
  }),
  'Envío de asignaciones: las que pasaron a Asignada y las que quedaron con su motivo (CA-2.3)',
);

export const reasignada = esquema(
  'TareaReasignada',
  z.strictObject({
    tareaId: z.uuid(),
    estado: estadoTarea,
    contratistaId: z.uuid(),
  }),
  'Tarea reasignada (RF-9)',
);

export const candidatos = esquema(
  'CandidatosDeTarea',
  z.array(
    z.strictObject({
      id: z.uuid(),
      nombre: z.string(),
      apellido: z.string(),
      calificacion: z
        .string()
        .nullable()
        .describe('Promedio interno, 1 a 5 con un decimal'),
      pctCorrecciones: z.string().nullable(),
      diasAtraso: z.number().int(),
      disponible: z.boolean(),
      diasOcupados: z.array(z.iso.date()),
      habilitado: z.boolean(),
      habilitacionVerificada: z.boolean(),
      previsto: z.boolean(),
    }),
  ),
  'Contratistas para la tarea con sus métricas internas (CA-2.1); solo la Arquitecta',
);

export { estadoTarea };

export const transicion = esquema(
  'TransicionDeTarea',
  z.strictObject({
    tareaId: z.uuid(),
    estado: estadoTarea,
    version: z.number().int(),
  }),
  'Estado y versión de la tarea después de la acción',
);

const dia = z.iso.date();
const nombreCompleto = { nombre: z.string(), apellido: z.string() };

export const misTareas = esquema(
  'MisTareas',
  z.array(
    z.strictObject({
      id: z.uuid(),
      titulo: z.string(),
      estado: estadoTarea,
      version: z.number().int(),
      obra: z.strictObject({ id: z.uuid(), nombre: z.string() }),
      direccion: z.string().nullable(),
      inicio: dia.nullable(),
      fin: dia.nullable(),
      montoContratista: z.string().nullable(),
      enviadaEn: z.iso.datetime().nullable(),
    }),
  ),
  'Tareas del contratista (RF-3)',
);

const pedido = z.strictObject({
  id: z.uuid(),
  material: z.string(),
  cantidad: z.string(),
  unidad: z.string().nullable(),
  fechaNecesaria: dia,
});

export const detalle = esquema(
  'DetalleDeTarea',
  z.object({
    id: z.uuid(),
    titulo: z.string(),
    estado: estadoTarea,
    version: z.number().int(),
    obra: z.strictObject({ id: z.uuid(), nombre: z.string() }),
    contratista: z.strictObject({ id: z.uuid(), ...nombreCompleto }).nullable(),
    montoContratista: z.string().nullable(),
    aprobadaEn: z.iso.datetime().nullable(),
    pagadaEn: z.iso.datetime().nullable(),
    etapa: z.string().nullable().optional(),
    inicio: dia.nullable().optional(),
    fin: dia.nullable().optional(),
    modalidad: z.string().optional(),
    duracionHoras: z.string().nullable().optional(),
    inicioReal: z.iso.datetime().nullable().optional(),
    alcance: z
      .array(
        z.strictObject({
          itemId: z.uuid(),
          descripcion: z.string(),
          unidad: z.string(),
          cantidad: z.string(),
        }),
      )
      .optional()
      .describe('Sin precios del presupuesto (CA-3.1)'),
    direccion: z.string().nullable().optional(),
    horariosPermitidos: z.unknown().optional(),
    bloqueo: z
      .strictObject({ motivo: z.string(), desde: z.iso.datetime() })
      .nullable()
      .optional(),
    asignacion: z
      .strictObject({
        enviadaEn: z.iso.datetime(),
        respuesta: z.string().nullable(),
        respondidaEn: z.iso.datetime().nullable(),
        motivoRechazo: z.string().nullable(),
        sinMateriales: z.boolean().nullable(),
        pedidos: z.array(pedido),
      })
      .nullable()
      .optional(),
    montoEditado: z.boolean().optional().describe('Solo la Arquitecta'),
    historialAsignaciones: z
      .array(
        z.strictObject({
          id: z.uuid(),
          contratistaId: z.uuid(),
          contratista: z.strictObject(nombreCompleto),
          enviadaEn: z.iso.datetime(),
          respuesta: z.string().nullable(),
          motivoRechazo: z.string().nullable(),
          cerradaEn: z.iso.datetime().nullable(),
          motivoCierre: z.string().nullable(),
        }),
      )
      .optional()
      .describe('Solo la Arquitecta (CA-9.2)'),
    historialEstados: z
      .array(
        z.strictObject({
          de: estadoTarea.nullable(),
          a: estadoTarea,
          motivo: z.string().nullable(),
          fecha: z.iso.datetime(),
        }),
      )
      .optional(),
  }),
  'Detalle de una tarea proyectado por perfil (Constitución II)',
);
