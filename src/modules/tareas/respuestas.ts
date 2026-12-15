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
