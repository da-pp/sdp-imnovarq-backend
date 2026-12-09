import { z } from 'zod';
import { esquema } from '../../common/openapi/documentar.js';
import { fecha } from '../../common/openapi/enumeraciones.js';
import { TipoAmbiente, TipoInmueble } from '../../generated/prisma/enums.js';

const decimal = z
  .string()
  .regex(/^\d+\.\d{2}$/)
  .describe('Decimal exacto con 2 decimales, como texto');

export const archivo = esquema(
  'Archivo',
  z.strictObject({
    id: z.uuid(),
    nombre: z.string(),
    mime: z.string(),
    bytes: z.number().int(),
    miniatura: z
      .boolean()
      .describe('Si ya está en GET /archivos/{id}/miniatura'),
    createdAt: fecha(),
  }),
);

export const ambiente = esquema(
  'AmbienteRelevado',
  z.strictObject({
    id: z.uuid(),
    tipo: z.enum(TipoAmbiente),
    nombre: z.string().nullable(),
    largo: decimal.nullable(),
    ancho: decimal.nullable(),
    alto: decimal.nullable(),
    observaciones: z.string().nullable(),
    archivos: z.array(archivo).describe('Fotos del ambiente'),
    actualizadoEn: fecha().describe('Última modificación (Constitución VI)'),
  }),
);

export const relevamiento = esquema(
  'Relevamiento',
  z.strictObject({
    id: z.uuid(),
    clienteId: z.uuid(),
    citaId: z.uuid().nullable(),
    direccion: z.string(),
    tipoInmueble: z.enum(TipoInmueble).nullable(),
    piso: z.string().nullable(),
    ascensor: z.boolean().nullable(),
    superficieTotal: decimal.nullable(),
    superficieIntervenir: decimal.nullable(),
    estructura: z.string().nullable(),
    estadoPrevio: z.string().nullable(),
    servicios: z.record(z.string(), z.boolean()).nullable(),
    acopio: z.string().nullable(),
    reglamento: z.record(z.string(), z.string()).nullable(),
    ambientes: z.array(ambiente),
    archivos: z
      .array(archivo)
      .describe('Adjuntos del relevamiento: planos, reglamento (CA-5.5)'),
    createdAt: fecha(),
    updatedAt: fecha(),
  }),
);
