import { z } from 'zod';
import { EstadoCita, MotivoCita } from '../../generated/prisma/enums.js';
import { esquema } from '../../common/openapi/documentar.js';
import { fecha } from '../../common/openapi/enumeraciones.js';

const campos = {
  id: z.uuid(),
  clienteId: z.uuid(),
  inicio: fecha(),
  fin: fecha(),
  duracionMin: z.number().int(),
  lugar: z.string().nullable(),
  link: z.string().nullable(),
  motivo: z.enum(MotivoCita),
  estado: z.enum(EstadoCita),
  motivoCancelacion: z.string().nullable(),
  citaAnteriorId: z
    .uuid()
    .nullable()
    .describe('La cita reprogramada de la que nace (CA-4.4)'),
  createdAt: fecha(),
  actualizadoEn: fecha().describe('Última modificación (Constitución VI)'),
};

export const cita = esquema('Cita', z.strictObject(campos));

const bloque = z.strictObject({ inicio: fecha(), fin: fecha() });

export const citaAgendada = esquema(
  'CitaAgendada',
  z.strictObject({
    ...campos,
    superposiciones: z
      .array(
        z.strictObject({
          tipo: z.enum(['CITA', 'OCUPADO']),
          citaId: z.uuid().optional(),
          inicio: fecha(),
          fin: fecha(),
        }),
      )
      .describe('Aviso sin bloqueo (CA-4.2)'),
    confirmacionEnviada: z.boolean(),
  }),
);

export const agenda = esquema(
  'Agenda',
  z.strictObject({
    citas: z.array(cita),
    ocupados: z
      .array(bloque)
      .describe('Bloques ocupados de Google Calendar, sin detalle (CA-4.7)'),
  }),
);
