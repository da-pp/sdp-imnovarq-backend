// Spec 010 (plan §6.2): cuerpos y respuestas de las credenciales QR.
import { z } from 'zod';
import { esquema } from '../../../common/openapi/documentar.js';

export const emisionCredencial = z.strictObject({
  ayudanteId: z
    .uuid()
    .optional()
    .describe('Ayudante del legajo; sin él, la del contratista'),
});
export type EmisionCredencial = z.infer<typeof emisionCredencial>;

export const revocacionCredencial = z.strictObject({
  motivo: z.string().trim().min(3).max(300),
});
export type RevocacionCredencial = z.infer<typeof revocacionCredencial>;

const credencialBase = z.strictObject({
  id: z.uuid(),
  persona: z.enum(['CONTRATISTA', 'AYUDANTE']),
  nombre: z.string(),
  dni: z
    .string()
    .nullable()
    .optional()
    .describe('Administración y el titular; la Arquitecta no lo recibe'),
  gremios: z
    .array(z.string())
    .describe('Gremios (rubros); el ayudante muestra los de su contratista'),
  obrasHoy: z
    .array(z.strictObject({ id: z.uuid(), nombre: z.string() }))
    .describe('Obras con turno hoy (H15)'),
  artVence: z.iso.date().nullable(),
  habilitadoHoy: z.boolean().describe('CA-7.1b'),
  estado: z.enum(['ACTIVA', 'REVOCADA']),
  url: z
    .string()
    .optional()
    .describe('Dirección del QR; no va si está revocada ni para la Arquitecta'),
  emitidaEn: z.iso.datetime(),
  revocadaEn: z.iso.datetime().nullable(),
  motivoRevocacion: z.string().nullable(),
});

export const credencial = esquema(
  'Credencial',
  credencialBase,
  'Credencial QR de un contratista o un ayudante (CA-6.1, CA-7.2)',
);

export const credenciales = esquema(
  'Credenciales',
  z.array(credencialBase),
  'Credenciales del legajo, activas y revocadas (plan §6.2)',
);

export const miCredencial = esquema(
  'MiCredencial',
  z.strictObject({
    titular: credencialBase,
    ayudantes: z.array(credencialBase),
  }),
  'Mi credencial y las de mis ayudantes activos (CA-6.1, CA-6.2)',
);

export const credencialPublica = esquema(
  'CredencialPublica',
  z.strictObject({
    nombre: z.string(),
    gremios: z.array(z.string()),
    habilitadoHoy: z.boolean(),
    tieneFoto: z.boolean(),
  }),
  'Lo único que muestra el QR: sin DNI ni obra (CA-7.1)',
);
