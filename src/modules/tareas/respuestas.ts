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
